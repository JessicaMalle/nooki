use nooki_collab::{err, Result};
use nooki_server::{start, Database};
use std::path::PathBuf;

#[tokio::main]
async fn main() -> Result<()> {
    let dir = PathBuf::from(std::env::var_os("NOOKI_DATA").unwrap_or_else(|| "nooki-data".into()));
    let mut args = std::env::args_os().skip(1);
    if let Some(cmd) = args.next() {
        if cmd == "owner" {
            println!("{}", Database::open(&dir)?.owner_session()?);
            return Ok(());
        }
        if cmd == "accounts" || cmd == "recover" || cmd == "freeze" || cmd == "thaw" {
            if !dir.join("server.sqlite").is_file() {
                return Err("Instance introuvable".into());
            }
            let mut db = Database::open(&dir)?;
            if cmd == "accounts" {
                println!("{}", db.accounts()?);
            } else if cmd == "recover" {
                let account = args
                    .next()
                    .and_then(|v| v.into_string().ok())
                    .ok_or("Identifiant de compte requis")?;
                println!("{}", db.recovery_code(&account)?);
            } else {
                db.set_read_only(cmd == "freeze")?;
            }
            return Ok(());
        }
        let path = PathBuf::from(args.next().ok_or("Fichier requis")?);
        if cmd == "import" {
            let name = args
                .next()
                .and_then(|v| v.into_string().ok())
                .ok_or("Nom du nouveau projet requis")?;
            println!("{}", Database::open(&dir)?.import_archive(&path, &name)?);
            return Ok(());
        }
        if cmd == "backup" {
            return Database::open(&dir)?.backup(&path);
        }
        if cmd == "restore" {
            return Database::restore(&path, &dir);
        }
        return Err("Commande inconnue".into());
    }
    let bind = std::env::var("NOOKI_BIND")
        .unwrap_or_else(|_| "127.0.0.1:7490".into())
        .parse()
        .map_err(err)?;
    let server = start(&dir, bind, std::env::var("NOOKI_ORIGIN").ok()).await?;
    println!("Nooki Server · {}", server.origin);
    #[cfg(unix)]
    {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .map_err(err)?;
        tokio::select! { _=term.recv()=>{},_=tokio::signal::ctrl_c()=>{} }
    }
    #[cfg(not(unix))]
    tokio::signal::ctrl_c().await.map_err(err)?;
    server.shutdown().await
}
