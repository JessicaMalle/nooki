use super::Database;
use nooki_collab::{err, id, Result};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::{json, Value};
use std::collections::BTreeMap;

pub(crate) const MODULES: [&str; 9] = [
    "ticket", "task", "page", "note", "file", "chat", "git", "agent", "portal",
];
pub(crate) type Rights = BTreeMap<String, u8>;
pub(crate) const DENIED: &str = "Accès refusé";

pub(crate) fn init(conn: &Connection) -> Result<()> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY,name TEXT);
    CREATE TABLE IF NOT EXISTS presence(project TEXT,account TEXT,status TEXT,seen INTEGER,PRIMARY KEY(project,account));
    CREATE TABLE IF NOT EXISTS notice_read(project TEXT,account TEXT,entity TEXT,PRIMARY KEY(project,account,entity));
    CREATE TABLE IF NOT EXISTS muted(project TEXT,account TEXT,PRIMARY KEY(project,account));
    CREATE TABLE IF NOT EXISTS quiet_rooms(project TEXT,account TEXT,room TEXT,PRIMARY KEY(project,account,room));
    CREATE TABLE IF NOT EXISTS directory(project TEXT,account TEXT,PRIMARY KEY(project,account));
    CREATE TABLE IF NOT EXISTS mandates(fingerprint BLOB PRIMARY KEY,project TEXT,ticket TEXT,issuer TEXT,name TEXT,expires INTEGER,claimed INTEGER);
    CREATE TABLE IF NOT EXISTS repositories(project TEXT,id TEXT,name TEXT,url TEXT,PRIMARY KEY(project,id));
    CREATE TABLE IF NOT EXISTS repo_access(project TEXT,repo TEXT,account TEXT,PRIMARY KEY(project,repo,account));
    CREATE TABLE IF NOT EXISTS blobs(project TEXT,id TEXT,owner TEXT,data TEXT DEFAULT '',size INTEGER,received INTEGER DEFAULT 0,raw_size INTEGER DEFAULT 0,finalized INTEGER DEFAULT 0,updated INTEGER,PRIMARY KEY(project,id));
    CREATE TABLE IF NOT EXISTS sessions(fingerprint BLOB PRIMARY KEY,account TEXT,expires INTEGER,device TEXT);
    CREATE TABLE IF NOT EXISTS pairing(fingerprint BLOB PRIMARY KEY,account TEXT,expires INTEGER,issuer BLOB);
    CREATE TABLE IF NOT EXISTS teams(id TEXT PRIMARY KEY,name TEXT,owner TEXT,chat INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,team TEXT,name TEXT,rights TEXT,version INTEGER DEFAULT 1,archived INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS grants(project TEXT,account TEXT,rights TEXT,PRIMARY KEY(project,account));
    CREATE TABLE IF NOT EXISTS memberships(project TEXT,account TEXT,epoch TEXT,PRIMARY KEY(project,account));
    CREATE TABLE IF NOT EXISTS invites(fingerprint BLOB PRIMARY KEY,project TEXT,rights TEXT,expires INTEGER,issuer TEXT,reference TEXT);
    CREATE TABLE IF NOT EXISTS handovers(team TEXT PRIMARY KEY,project TEXT,issuer TEXT,account TEXT,expires INTEGER);
    CREATE TABLE IF NOT EXISTS profiles(project TEXT,name TEXT,rights TEXT,PRIMARY KEY(project,name));
    CREATE TABLE IF NOT EXISTS assignments(project TEXT,account TEXT,profile TEXT,overrides TEXT,PRIMARY KEY(project,account));
    CREATE TABLE IF NOT EXISTS audit(seq INTEGER PRIMARY KEY,actor TEXT,action TEXT,project TEXT,at INTEGER DEFAULT(unixepoch()));
    INSERT OR IGNORE INTO accounts VALUES('owner','Propriétaire');").map_err(err)
}
pub(crate) fn digest(token: &str) -> Vec<u8> {
    ring::digest::digest(&ring::digest::SHA256, token.as_bytes())
        .as_ref()
        .to_vec()
}
pub(crate) fn secret() -> String {
    format!("{}{}", id(), id())
}
pub(crate) fn field<'a>(input: &'a Value, k: &str) -> Result<&'a str> {
    input[k]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 256 && !s.chars().any(char::is_control))
        .ok_or_else(|| format!("Champ invalide · {k}"))
}
pub(crate) fn levels(v: &Value) -> Result<String> {
    let rights: Rights = serde_json::from_value(v.clone()).map_err(err)?;
    if rights
        .iter()
        .any(|(m, l)| !MODULES.contains(&m.as_str()) || *l > 4)
    {
        return Err("Droits invalides".into());
    }
    serde_json::to_string(&rights).map_err(err)
}
fn session(db: &Connection, user: &str) -> Result<String> {
    let token = secret();
    db.execute(
        "INSERT INTO sessions VALUES(?,?,unixepoch()+2592000,?)",
        params![digest(&token), user, id()],
    )
    .map_err(err)?;
    Ok(token)
}

pub(crate) fn query(db: &Connection, sql: &str, bindings: impl rusqlite::Params) -> Result<Value> {
    let mut stmt = db.prepare(sql).map_err(err)?;
    let result = stmt
        .query_map(bindings, |row| row.get::<_, String>(0))
        .map_err(err)?;
    let values = result
        .map(|s| serde_json::from_str::<Value>(&s.map_err(err)?).map_err(err))
        .collect::<Result<Vec<_>>>()?;
    Ok(Value::Array(values))
}

pub(crate) struct Access {
    pub repositories: Value,
    pub owner: bool,
    pub rights: Rights,
    pub version: i64,
    pub archived: bool,
}
impl Access {
    pub fn level(&self, module: &str) -> u8 {
        self.rights.get(module).copied().unwrap_or_default()
    }
}
pub(crate) fn access(tx: &Transaction<'_>, user: &str, project: &str) -> Result<Access> {
    let (owner,modules,grant,version,chat,archived):(String,String,Option<String>,i64,bool,bool)=
        tx.query_row("SELECT t.owner,p.rights,g.rights,p.version,t.chat,p.archived FROM projects p
        JOIN teams t ON t.id=p.team LEFT JOIN grants g ON g.project=p.id AND g.account=? WHERE p.id=?",
        params![user,project],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?))).map_err(|_|DENIED)?;
    let owner = owner == user;
    if !owner && grant.is_none() {
        return Err(DENIED.into());
    }
    let mut rights: Rights = serde_json::from_str(&modules).map_err(err)?;
    if !owner {
        let grants: Rights = serde_json::from_str(&grant.unwrap_or_default()).map_err(err)?;
        for (m, v) in &mut rights {
            *v = (*v).min(*grants.get(m).unwrap_or(&0));
        }
    }
    if !chat {
        rights.insert("chat".into(), 0);
    }
    Ok(Access {
        repositories: if rights.get("git").copied().unwrap_or_default() > 0 {
            query(tx,"SELECT json_object('id',r.id,'name',r.name,'url',r.url) FROM repositories r WHERE r.project=? AND (? OR EXISTS(SELECT 1 FROM repo_access a WHERE a.project=r.project AND a.repo=r.id AND a.account=?)) ORDER BY r.name",params![project,owner,user])?
        } else {
            json!([])
        },
        owner,
        rights,
        version,
        archived,
    })
}

impl Database {
    // Local console only. Never route recovery or migration controls through HTTP.
    pub fn accounts(&self) -> Result<Value> {
        query(
            &self.conn,
            "SELECT json_object('id',id,'name',name) FROM accounts ORDER BY id",
            [],
        )
    }

    pub fn recovery_code(&mut self, account: &str) -> Result<String> {
        let tx = self.conn.transaction().map_err(err)?;
        let code = secret();
        tx.execute("DELETE FROM pairing WHERE account=?", [account])
            .map_err(err)?;
        let created = tx
            .execute(
                "INSERT INTO pairing SELECT ?,id,unixepoch()+600,NULL FROM accounts WHERE id=?",
                params![digest(&code), account],
            )
            .map_err(err)?;
        if created != 1 {
            return Err("Compte inconnu".into());
        }
        tx.execute("DELETE FROM sessions WHERE account=?", [account])
            .map_err(err)?;
        tx.execute("DELETE FROM mandates WHERE issuer=?", [account])
            .map_err(err)?;
        tx.execute(
            "INSERT INTO audit(actor,action,project) VALUES(?,'recovery',NULL)",
            [account],
        )
        .map_err(err)?;
        tx.commit().map_err(err)?;
        Ok(code)
    }

    pub fn set_read_only(&self, frozen: bool) -> Result<()> {
        self.conn
            .execute(
                "INSERT OR REPLACE INTO meta VALUES('read_only',?)",
                [if frozen { "1" } else { "0" }],
            )
            .map_err(err)?;
        Ok(())
    }

    pub fn is_read_only(&self) -> Result<bool> {
        let val: Option<String> = self
            .conn
            .query_row("SELECT v FROM meta WHERE k='read_only'", [], |r| r.get(0))
            .optional()
            .map_err(err)?;
        Ok(val.as_deref() == Some("1"))
    }

    pub fn owner_session(&self) -> Result<String> {
        session(&self.conn, "owner")
    }

    pub fn doctor(dir: &std::path::Path) -> Result<Value> {
        let sqlite_path = dir.join("server.sqlite");
        if !sqlite_path.is_file() {
            return Err("Instance introuvable".into());
        }
        let conn =
            Connection::open_with_flags(&sqlite_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
                .map_err(err)?;
        let quick_check: String = conn
            .query_row("PRAGMA quick_check", [], |r| r.get(0))
            .map_err(err)?;
        let schema_version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .map_err(err)?;
        let instance: Option<String> = conn
            .query_row("SELECT v FROM meta WHERE k='instance'", [], |r| r.get(0))
            .optional()
            .map_err(err)?;
        let read_only: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM meta WHERE k='read_only' AND v='1')",
                [],
                |r| r.get(0),
            )
            .unwrap_or(false);
        let projects: i64 = conn
            .query_row("SELECT count(*) FROM projects", [], |r| r.get(0))
            .unwrap_or(0);
        let events: i64 = conn
            .query_row("SELECT count(*) FROM events", [], |r| r.get(0))
            .unwrap_or(0);
        let finalized_blobs: i64 = if schema_version >= 2 {
            conn.query_row("SELECT count(*) FROM blobs WHERE finalized=1", [], |r| {
                r.get(0)
            })
            .unwrap_or(0)
        } else {
            conn.query_row("SELECT count(*) FROM blobs", [], |r| r.get(0))
                .unwrap_or(0)
        };
        Ok(json!({
            "ok": quick_check == "ok",
            "integrity": quick_check,
            "protocol": nooki_collab::PROTOCOL,
            "schemaVersion": schema_version,
            "instance": instance,
            "readOnly": read_only,
            "projects": projects,
            "events": events,
            "finalizedBlobs": finalized_blobs,
        }))
    }

    pub fn download_file_bytes(
        &self,
        token: &str,
        project: &str,
        file_id: &str,
    ) -> Result<(String, Vec<u8>)> {
        let tx = self.conn.unchecked_transaction().map_err(err)?;
        let user: String = tx
            .query_row(
                "SELECT account FROM sessions WHERE fingerprint=? AND expires>unixepoch()",
                [digest(token)],
                |r| r.get(0),
            )
            .map_err(|_| "Session expirée")?;
        let acc = access(&tx, &user, project)?;
        crate::records::read_authorized_file_bytes(&tx, &self.dir, project, &user, &acc, file_id)
    }

    pub fn action(&mut self, token: &str, input: Value) -> Result<Value> {
        let tx = self.conn.transaction().map_err(err)?;
        let action = field(&input, "action")?;
        let frozen: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM meta WHERE k='read_only' AND v='1')",
                [],
                |r| r.get(0),
            )
            .map_err(err)?;
        if frozen
            && !matches!(
                action,
                "list"
                    | "sessions"
                    | "logout"
                    | "revoke_device"
                    | "policy"
                    | "changes"
                    | "directory"
                    | "history"
                    | "download"
                    | "diagnostics"
                    | "inbox"
            )
        {
            return Err("Instance en lecture seule pendant le transfert".into());
        }
        if frozen
            && action == "inbox"
            && (input.get("mute").is_some() || input.get("read").is_some())
        {
            return Err("Instance en lecture seule pendant le transfert".into());
        }
        let actor: Option<String> = tx
            .query_row(
                "SELECT account FROM sessions WHERE fingerprint=? AND expires>unixepoch()",
                [digest(token)],
                |r| r.get(0),
            )
            .optional()
            .map_err(err)?;
        let response = if action == "agent" {
            crate::agents::run(&tx, &self.dir, token, &input)?
        } else if action == "pair" {
            let proof = digest(field(&input, "code")?);
            let account:String=tx.query_row("SELECT p.account FROM pairing p LEFT JOIN sessions s ON p.issuer=s.fingerprint WHERE p.fingerprint=? AND p.expires>unixepoch() AND (p.issuer IS NULL OR s.expires>unixepoch())",[&proof],|r|r.get(0)).map_err(|_|"Code expiré ou indisponible")?;
            tx.execute("DELETE FROM pairing WHERE fingerprint=?", [proof])
                .map_err(err)?;
            json!({"token":session(&tx,&account)?})
        } else if action == "preview_invite" {
            let proof = digest(field(&input, "invite")?);
            let (preview,grant,modules,chat):(String,String,String,bool)=tx.query_row(
                "SELECT json_object('team',t.name,'project',p.name,'expires',i.expires,'version',p.version),i.rights,p.rights,t.chat
                 FROM invites i JOIN projects p ON p.id=i.project JOIN teams t ON t.id=p.team
                 WHERE fingerprint=? AND expires>unixepoch() AND issuer=t.owner AND p.archived=0",
                [proof],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).map_err(|_|"Invitation expirée ou indisponible")?;
            let mut view: Value = serde_json::from_str(&preview).map_err(err)?;
            let limit: Rights = serde_json::from_str(&modules).map_err(err)?;
            let mut rights: Rights = serde_json::from_str(&grant).map_err(err)?;
            for (key, value) in &mut rights {
                *value = if key == "chat" && !chat {
                    0
                } else {
                    (*value).min(*limit.get(key).unwrap_or(&0))
                };
            }
            view["rights"] = json!(rights);
            view
        } else if action == "accept" || action == "join" {
            if action == "join" && actor.is_none() {
                return Err("Session expirée".into());
            }
            let proof = digest(field(&input, "invite")?);
            let (project,grant):(String,String)=tx.query_row("SELECT i.project,i.rights FROM invites i JOIN projects p ON p.id=i.project JOIN teams t ON t.id=p.team WHERE fingerprint=? AND expires>unixepoch() AND issuer=t.owner AND p.archived=0",[&proof],|r|Ok((r.get(0)?,r.get(1)?))).map_err(|_|"Invitation expirée ou indisponible")?;
            if let Some(version) = input.get("version") {
                let current: i64 = tx
                    .query_row("SELECT version FROM projects WHERE id=?", [&project], |r| {
                        r.get(0)
                    })
                    .map_err(err)?;
                if version != &json!(current) {
                    return Err("Droits modifiés. Vérifie de nouveau l’invitation.".into());
                }
            }
            let account = match actor {
                Some(user) => user,
                None => {
                    let user = id();
                    tx.execute(
                        "INSERT INTO accounts VALUES(?,?)",
                        params![user, field(&input, "name")?],
                    )
                    .map_err(err)?;
                    user
                }
            };
            tx.execute(
                "INSERT INTO grants VALUES(?,?,?)",
                params![project, account, grant],
            )
            .map_err(|_| "Cette personne a déjà accès au projet")?;
            tx.execute("DELETE FROM invites WHERE fingerprint=?", [proof])
                .map_err(err)?;
            // A device can miss both a removal and the new invitation while offline.
            tx.execute(
                "INSERT OR REPLACE INTO memberships VALUES(?,?,?)",
                params![project, account, id()],
            )
            .map_err(err)?;
            tx.execute(
                "UPDATE projects SET version=version+1 WHERE id=?",
                [&project],
            )
            .map_err(err)?;
            if action == "join" {
                json!({"project":project})
            } else {
                json!({"token":session(&tx,&account)?,"project":project})
            }
        } else {
            let user = actor.ok_or("Session expirée")?;
            match action{
                "list"=>json!({"user":user,"projects":query(&tx,
                    "SELECT json_object('id',p.id,'name',p.name,'team',t.name,'teamId',t.id,'owner',t.owner=?1,'archived',p.archived)
                    FROM projects p JOIN teams t ON p.team=t.id WHERE t.owner=?1 OR EXISTS(SELECT 1 FROM grants g WHERE g.project=p.id AND g.account=?1) ORDER BY t.name,p.name",[&user])?}),
                "logout"=>{tx.execute("DELETE FROM sessions WHERE fingerprint=?",[digest(token)]).map_err(err)?;json!({})},
                "pair_code"=>{
                    let code=secret();
                    tx.execute("DELETE FROM pairing WHERE issuer=? OR expires<=unixepoch()",[digest(token)]).map_err(err)?;
                    tx.execute("INSERT INTO pairing VALUES(?,?,unixepoch()+600,?)",params![digest(&code),user,digest(token)]).map_err(err)?;
                    json!({"code":code})
                },
                "sessions"=>query(&tx,"SELECT json_object('device',device,'expires',expires,'current',fingerprint=?2) FROM sessions WHERE account=?1 AND expires>unixepoch()",params![user,digest(token)])?,
                "revoke_device"=>{tx.execute("DELETE FROM sessions WHERE account=? AND device=?",params![user,field(&input,"device")?]).map_err(err)?;json!({})},
                "create" if user=="owner" || input["teamId"].is_string()=>{
                    let team=if let Some(team)=input["teamId"].as_str(){
                        tx.query_row("SELECT id FROM teams WHERE id=? AND owner=?",params![team,user],|r|r.get::<_,String>(0)).map_err(|_|DENIED)?
                    }else{
                        let team=id();
                        tx.execute("INSERT INTO teams(id,name,owner) VALUES(?,?,?)",params![team,field(&input,"team")?,user]).map_err(err)?;
                        team
                    };
                    let project=id();
                    let rights=levels(&input["rights"])?;
                    tx.execute("INSERT INTO projects(id,name,team,rights) VALUES(?,?,?,?)",params![project,field(&input,"name")?,team,rights]).map_err(err)?;
                    json!({"project":project})
                },
                _=>{
                    let project=field(&input,"project")?;
                    let mut access=access(&tx,&user,project)?;
                    access.archived|=frozen;
                    match action{
                        "handover"=>{
                            let issuer:String=tx.query_row("SELECT h.issuer FROM handovers h JOIN teams t ON h.team=t.id WHERE h.project=? AND h.account=? AND h.issuer=t.owner AND h.expires>unixepoch()",params![project,user],|r|r.get(0)).map_err(|_|DENIED)?;
                            let accepted=input["accept"].as_bool().ok_or(DENIED)?;
                            if accepted{transfer(&tx,project,&issuer,&user)?;}
                            tx.execute("DELETE FROM handovers WHERE project=?",[project]).map_err(err)?;
                            tx.execute("INSERT INTO audit(actor,action,project) VALUES(?,?,?)",params![user,if accepted{"accepted_transfer"}else{"declined_transfer"},project]).map_err(err)?;
                            json!({})
                        }
                        "leave" if !access.owner=>{
                            remove_member(&tx,project,&user)?;
                            tx.execute("UPDATE projects SET version=version+1 WHERE id=?",[project]).map_err(err)?;
                            json!({})
                        }
                        "changes"=>crate::records::changes(&tx,project,&user,&access,&input)?,
                        "inbox"=>crate::records::inbox(&tx,project,&user,&access,&input)?,
                        "diagnostics" if access.owner=>{
                            let reserved:i64=tx.query_row("SELECT COALESCE(sum(size),0) FROM blobs WHERE project=?",[project],|r|r.get(0)).map_err(err)?;
                            let events_count:i64=tx.query_row("SELECT count(*) FROM events WHERE project=?",[project],|r|r.get(0)).map_err(err)?;
                            let receipts_count:i64=tx.query_row("SELECT count(*) FROM receipts WHERE project=?",[project],|r|r.get(0)).map_err(err)?;
                            let disk_bytes=crate::blobs::project_disk_bytes(&self.dir,project);
                            let audit=query(&tx,"SELECT json_object('action',action,'at',at) FROM audit WHERE project=? ORDER BY seq DESC LIMIT 50",[project])?;
                            json!({"protocol":nooki_collab::PROTOCOL,"version":access.version,"archived":access.archived,"reserved":reserved,"diskBlobsBytes":disk_bytes,"eventsCount":events_count,"receiptsCount":receipts_count,"quota":crate::records::project_quota_bytes(),"audit":audit})
                        }
                        "mandate"|"cancel_mandate"=>crate::agents::mandate(&tx,project,&user,&input)?,
                        "directory" if access.level("chat")>0=>crate::chat::directory(&tx,project,&user)?,
                        "presence" if access.level("chat")>0 && !access.archived=>{
                            let status=field(&input,"status")?;
                            if !matches!(status,"available"|"busy"|"away"|"invisible"){return Err("État invalide".into());}
                            tx.execute("INSERT OR REPLACE INTO presence VALUES(?,?,?,unixepoch())",params![project,user,status]).map_err(err)?;
                            crate::chat::directory(&tx,project,&user)?
                        }
                        "upload"|"download"|"history"=>crate::records::content(&tx,&self.dir,project,&user,&access,&input)?,
                        "apply"=>crate::records::mutate(&tx,&self.dir,project,&user,&access,&input)?,
                        "policy"=>{
                            let mut result=json!({"version":access.version,"rights":access.rights,"owner":access.owner,"archived":access.archived,"repositories":access.repositories});
                            result["handover"]=tx.query_row("SELECT EXISTS(SELECT 1 FROM handovers WHERE project=? AND account=? AND expires>unixepoch())",params![project,user],|r|r.get::<_,bool>(0)).map_err(err)?.into();
                            if access.owner{
                                result["repoAccess"]=query(&tx,"SELECT json_object('repo',repo,'account',account) FROM repo_access WHERE project=?",[project])?;
                                result["members"]=query(&tx,"SELECT json_object('id',a.id,'name',a.name,'rights',json(g.rights),'profile',s.profile,'overrides',json(s.overrides)) FROM accounts a JOIN grants g ON g.account=a.id LEFT JOIN assignments s ON s.project=g.project AND s.account=g.account WHERE g.project=?",[project])?;
                                result["profiles"]=query(&tx,"SELECT json_object('name',name,'rights',json(rights)) FROM profiles WHERE project=? ORDER BY name",[project])?;
                                result["directory"]=query(&tx,"SELECT json_quote(account) FROM directory WHERE project=?",[project])?;
                                result["invites"]=query(&tx,"SELECT json_object('id',reference,'expires',expires) FROM invites WHERE project=? AND expires>unixepoch()",[project])?;
                                result["modules"]=tx.query_row("SELECT rights FROM projects WHERE id=?",[project],|row|row.get::<_,String>(0)).map_err(err).and_then(|v|serde_json::from_str(&v).map_err(err))?;
                                result["chat"]=tx.query_row("SELECT chat FROM teams WHERE id=(SELECT team FROM projects WHERE id=?)",[project],|r|r.get::<_,bool>(0)).map_err(err)?.into();
                            }
                            result
                        }
                        "invite" if access.owner && !access.archived=>{
                            let invite=secret();
                            tx.execute("INSERT INTO invites VALUES(?,?,?,unixepoch()+604800,?,?)",params![digest(&invite),project,levels(&input["rights"])?,user,id()]).map_err(err)?;
                            json!({"invite":invite})
                        }
                        "policy_update" if access.owner=>{
                            if input["version"]!=access.version{return Err("Actualise les droits avant de continuer.".into());}
                            match field(&input,"op")?{
                                "directory" if !access.archived=>{
                                    let person=field(&input,"account")?;
                                    if input["allow"]==true{
                                        tx.execute("INSERT OR IGNORE INTO directory SELECT project,account FROM grants WHERE project=? AND account=?",params![project,person]).map_err(err)?;
                                    }else{
                                        tx.execute("DELETE FROM directory WHERE project=? AND account=?",params![project,person]).map_err(err)?;
                                    }
                                },
                                "profile"|"assign_profile"|"delete_profile" if !access.archived=>crate::profiles::update(&tx,project,&input)?,
                                "repository"|"repository_access" if !access.archived && access.level("git")==4=>crate::repositories::update(&tx,project,&input)?,
                                "modules"=>{tx.execute("UPDATE projects SET rights=? WHERE id=?",params![levels(&input["rights"])?,project]).map_err(err)?;},
                                "grant"=>{tx.execute("UPDATE grants SET rights=? WHERE project=? AND account=?",params![levels(&input["rights"])?,project,field(&input,"account")?]).map_err(err)?;},
                                "remove"=>remove_member(&tx,project,field(&input,"account")?)?,
                                "transfer" if !access.archived=>{
                                    let successor=field(&input,"account")?;
                                    if successor==user || tx.execute("INSERT OR REPLACE INTO handovers SELECT p.team,p.id,?,g.account,unixepoch()+604800 FROM projects p JOIN grants g ON g.project=p.id WHERE p.id=? AND g.account=?",params![user,project,successor]).map_err(err)?!=1{return Err(DENIED.into())}
                                },
                                "cancel_transfer"=>{tx.execute("DELETE FROM handovers WHERE team=(SELECT team FROM projects WHERE id=?)",[project]).map_err(err)?;},
                                "archive"=>{tx.execute("UPDATE projects SET archived=1-archived WHERE id=?",[project]).map_err(err)?;},
                                "cancel"=>{tx.execute("DELETE FROM invites WHERE project=? AND reference=?",params![project,field(&input,"reference")?]).map_err(err)?;},
                                "chat"=>{
                                    tx.execute("UPDATE teams SET chat=1-chat WHERE id=(SELECT team FROM projects WHERE id=?)",[project]).map_err(err)?;
                                    tx.execute("DELETE FROM presence WHERE project IN (SELECT id FROM projects WHERE team=(SELECT team FROM projects WHERE id=?))",[project]).map_err(err)?;
                                    tx.execute("UPDATE projects SET version=version+1 WHERE team=(SELECT team FROM projects WHERE id=?) AND id<>?",[project,project]).map_err(err)?;
                                },
                                _=>return Err(DENIED.into())
                            }
                            match field(&input,"op")?{
                                "modules"|"archive"=>{tx.execute("DELETE FROM mandates WHERE project=?",[project]).map_err(err)?;},
                                "grant"=>{
                                    let account=field(&input,"account")?;
                                    tx.execute("DELETE FROM assignments WHERE project=? AND account=?",params![project,account]).map_err(err)?;
                                    tx.execute("DELETE FROM mandates WHERE project=? AND issuer=?",params![project,account]).map_err(err)?;
                                },
                                _=>{}
                            }
                            tx.execute("UPDATE projects SET version=version+1 WHERE id=?",[project]).map_err(err)?;
                            tx.execute("DELETE FROM presence WHERE project=?1 AND NOT EXISTS(SELECT 1 FROM projects p JOIN teams t ON t.id=p.team LEFT JOIN grants g ON g.project=p.id AND g.account=presence.account WHERE p.id=?1 AND p.archived=0 AND t.chat=1 AND json_extract(p.rights,'$.chat')>0 AND (presence.account=t.owner OR json_extract(g.rights,'$.chat')>0))",[project]).map_err(err)?;
                            tx.execute("DELETE FROM blobs WHERE project=?1 AND NOT EXISTS(SELECT 1 FROM events WHERE project=?1 AND entity=blobs.id) AND NOT EXISTS(SELECT 1 FROM projects p JOIN teams t ON p.team=t.id LEFT JOIN grants g ON g.project=p.id AND g.account=blobs.owner WHERE p.id=?1 AND p.archived=0 AND json_extract(p.rights,'$.file')>=3 AND (t.owner=blobs.owner OR json_extract(g.rights,'$.file')>=3))",[project]).map_err(err)?;
                            tx.execute("INSERT INTO audit(actor,action,project) VALUES(?,?,?)",params![user,field(&input,"op")?,project]).map_err(err)?;
                            json!({})
                        }
                        _=>return Err(DENIED.into())
                    }
                }
            }
        };
        tx.commit().map_err(err)?;
        if matches!(action, "leave" | "policy_update" | "handover" | "upload") {
            let mut active_staging = std::collections::HashSet::new();
            if let Ok(mut stmt) = self
                .conn
                .prepare("SELECT project, id FROM blobs WHERE finalized = 0")
            {
                if let Ok(rows) =
                    stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
                {
                    for pair in rows.flatten() {
                        active_staging.insert(pair);
                    }
                }
            }
            crate::blobs::prune_orphan_staging(&self.dir, &active_staging);
        }
        if matches!(
            action,
            "apply"
                | "agent"
                | "accept"
                | "join"
                | "policy_update"
                | "leave"
                | "handover"
                | "revoke_device"
                | "logout"
        ) {
            self.updates.send_replace(());
        }
        Ok(response)
    }
}

fn remove_member(tx: &Transaction<'_>, project: &str, account: &str) -> Result<()> {
    if tx
        .execute(
            "DELETE FROM grants WHERE project=? AND account=?",
            params![project, account],
        )
        .map_err(err)?
        != 1
    {
        return Err(DENIED.into());
    }
    for sql in [
        "DELETE FROM memberships WHERE project=? AND account=?",
        "DELETE FROM blobs WHERE project=? AND owner=? AND NOT EXISTS(SELECT 1 FROM events WHERE project=blobs.project AND entity=blobs.id)",
        "DELETE FROM repo_access WHERE project=? AND account=?",
        "DELETE FROM mandates WHERE project=? AND issuer=?",
        "DELETE FROM presence WHERE project=? AND account=?",
        "DELETE FROM notice_read WHERE project=? AND account=?",
        "DELETE FROM muted WHERE project=? AND account=?",
        "DELETE FROM quiet_rooms WHERE project=? AND account=?",
        "DELETE FROM directory WHERE project=? AND account=?",
        "DELETE FROM handovers WHERE project=? AND account=?",
        "DELETE FROM assignments WHERE project=? AND account=?",
    ] {
        tx.execute(sql, params![project, account]).map_err(err)?;
    }
    Ok(())
}

fn transfer(tx: &Transaction<'_>, project: &str, owner: &str, successor: &str) -> Result<()> {
    if owner == successor {
        return Err(DENIED.into());
    }
    let team:String=tx.query_row("SELECT p.team FROM projects p JOIN grants g ON p.id=g.project JOIN teams t ON t.id=p.team WHERE p.id=? AND g.account=? AND t.owner=?",params![project,successor,owner],|r|r.get(0)).map_err(|_|DENIED)?;
    tx.execute(
        "UPDATE teams SET owner=? WHERE id=?",
        params![successor, team],
    )
    .map_err(err)?;
    tx.execute("DELETE FROM blobs WHERE project IN (SELECT id FROM projects WHERE team=?) AND owner=? AND NOT EXISTS(SELECT 1 FROM events WHERE project=blobs.project AND entity=blobs.id)",params![team,owner]).map_err(err)?;
    for sql in [
        "DELETE FROM grants WHERE project IN (SELECT id FROM projects WHERE team=?) AND account IN (?,?)",
        "DELETE FROM assignments WHERE project IN (SELECT id FROM projects WHERE team=?) AND account IN (?,?)",
        "DELETE FROM directory WHERE project IN (SELECT id FROM projects WHERE team=?) AND account IN (?,?)",
        "DELETE FROM presence WHERE project IN (SELECT id FROM projects WHERE team=?) AND account IN (?,?)",
        "DELETE FROM repo_access WHERE project IN (SELECT id FROM projects WHERE team=?) AND account IN (?,?)",
    ]{tx.execute(sql,params![team,owner,successor]).map_err(err)?;}
    for sql in [
        "DELETE FROM invites WHERE project IN (SELECT id FROM projects WHERE team=?)",
        "DELETE FROM mandates WHERE project IN (SELECT id FROM projects WHERE team=?)",
        "UPDATE projects SET version=version+1 WHERE team=?",
    ] {
        tx.execute(sql, [&team]).map_err(err)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pairing_join_and_ownership_transfer() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Database::open(dir.path()).unwrap();
        let owner = db.owner_session().unwrap();
        let project = db
            .action(
                &owner,
                json!({"action":"create","team":"T","name":"One","rights":{"ticket":4}}),
            )
            .unwrap()["project"]
            .clone();
        assert!(db
            .action(&owner, json!({"action":"leave","project":project}))
            .is_err());
        let invite = db
            .action(
                &owner,
                json!({"action":"invite","project":project,"rights":{"ticket":1}}),
            )
            .unwrap();
        let result = db
            .action(
                "",
                json!({"action":"accept","invite":invite["invite"],"name":"Alex"}),
            )
            .unwrap();
        let user = result["token"].as_str().unwrap();
        let list = db.action(user, json!({"action":"list"})).unwrap();
        let team = list["projects"][0]["teamId"].clone();
        let other = db
            .action(
                &owner,
                json!({"action":"create","teamId":team,"name":"Two","rights":{"ticket":4}}),
            )
            .unwrap()["project"]
            .clone();
        let invite = db
            .action(
                &owner,
                json!({"action":"invite","project":other,"rights":{"ticket":1}}),
            )
            .unwrap();
        db.action(user, json!({"action":"join","invite":invite["invite"]}))
            .unwrap();
        let code = db.action(user, json!({"action":"pair_code"})).unwrap();
        let pair = json!({"action":"pair","code":code["code"]});
        let paired = db.action("", pair.clone()).unwrap();
        assert!(db.action("", pair).is_err());
        let device = paired["token"].as_str().unwrap();
        assert_eq!(
            db.action(device, json!({"action":"list"})).unwrap()["projects"]
                .as_array()
                .unwrap()
                .len(),
            2
        );
        let devices = db.action(user, json!({"action":"sessions"})).unwrap();
        let d = devices
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["current"] == 0)
            .unwrap();
        db.action(user, json!({"action":"revoke_device","device":d["device"]}))
            .unwrap();
        assert!(db.action(device, json!({"action":"list"})).is_err());
        let version = db
            .action(&owner, json!({"action":"policy","project":project}))
            .unwrap()["version"]
            .clone();
        let transfer = json!({"action":"policy_update","project":project,"version":version,"op":"transfer","account":list["user"]});
        assert!(db.action(user, transfer.clone()).is_err());
        db.action(&owner, transfer).unwrap();
        assert!(
            db.action(&owner, json!({"action":"policy","project":project}))
                .unwrap()["owner"]
                == true
        );
        assert!(db
            .action(
                &owner,
                json!({"action":"handover","project":project,"accept":true})
            )
            .is_err());
        db.action(
            user,
            json!({"action":"handover","project":project,"accept":true}),
        )
        .unwrap();
        assert_eq!(
            db.action(&owner, json!({"action":"list"})).unwrap()["projects"],
            json!([])
        );
        assert_eq!(
            db.action(user, json!({"action":"policy","project":other}))
                .unwrap()["owner"],
            true
        );
    }
    #[test]
    fn restricted_invitation_is_one_time_and_revocable() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Database::open(dir.path()).unwrap();
        let admin = db.owner_session().unwrap();
        let create = json!({"action":"create","team":"Studio","name":"Board","rights":{"ticket":4,"chat":4}});
        let p = db.action(&admin, create.clone()).unwrap()["project"].clone();
        let hidden = db.action(&admin, create).unwrap()["project"].clone();
        let code = db
            .action(
                &admin,
                json!({"action":"invite","project":p,"rights":{"ticket":2,"note":4,"chat":4}}),
            )
            .unwrap();
        let accept = json!({"action":"accept","invite":code["invite"],"name":"Guest"});
        let preview = json!({"action":"preview_invite","invite":code["invite"]});
        let view = db.action("", preview.clone()).unwrap();
        assert_eq!(view["rights"]["chat"], 0);
        assert!(view.get("token").is_none());
        let mut stale = accept.clone();
        stale["version"] = json!(0);
        assert!(db.action("", stale).is_err());
        assert_eq!(view, db.action("", preview).unwrap());
        let reply = db.action("", accept.clone()).unwrap();
        let guest = reply["token"].as_str().unwrap();
        assert!(db.action("", accept).is_err());
        let list = db.action(guest, json!({"action":"list"})).unwrap();
        assert_eq!(list["projects"].as_array().unwrap().len(), 1);
        assert!(db
            .action(guest, json!({"action":"policy","project":hidden}))
            .is_err());
        let policy = json!({"action":"policy","project":p});
        let rights = db.action(guest, policy.clone()).unwrap();
        assert_eq!(rights["rights"]["ticket"], 2);
        assert_eq!(rights["rights"]["chat"], 0);
        assert!(rights["rights"]["note"].is_null());
        let removal = json!({"action":"policy_update","op":"remove","project":p,"version":rights["version"],"account":list["user"]});
        assert!(db.action(guest, removal.clone()).is_err());
        db.action(&admin, removal.clone()).unwrap();
        assert!(db.action(&admin, removal).is_err());
        assert!(db.action(guest, policy).is_err());
    }
}
