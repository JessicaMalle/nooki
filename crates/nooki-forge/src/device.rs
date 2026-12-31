use nooki_core::credentials::https_origin;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("Nooki")
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())
}
fn github_id() -> Result<&'static str, String> {
    option_env!("NOOKI_GITHUB_CLIENT_ID")
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "Cette édition de Nooki ne contient pas l’identifiant de la GitHub App. Utilise GitHub CLI ou un jeton, ou installe une édition configurée.".into())
}
pub fn github_available() -> bool {
    github_id().is_ok()
}

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
#[derive(Serialize, Deserialize)]
pub struct Renewal {
    pub refresh: String,
    pub expires: u64,
}
pub struct Grant {
    pub token: String,
    pub renewal: Option<Renewal>,
}
pub struct Challenge {
    pub server: Option<String>,
    pub code: String,
    device: String,
    pub interval: u64,
    pub deadline: Instant,
}
fn network(_: reqwest::Error) -> String {
    "Serveur inaccessible. Vérifie l’adresse HTTPS, le certificat et ta connexion réseau, puis réessaie.".into()
}
async fn post(url: &str, data: Value) -> Result<Value, String> {
    let req = client()?.post(url).header("Accept", "application/json");
    let req = if url.starts_with("https://github.com/login/") {
        req.form(&data)
    } else {
        req.header("X-Requested-With", "GitNook").json(&data)
    };
    let res = req.send().await.map_err(network)?;
    if res.status().as_u16() == 429 {
        return Err("Trop de tentatives. Réessaie dans quelques minutes.".into());
    }
    res.json().await.map_err(|_| {
        "Réponse inattendue du serveur. Vérifie la version et l’adresse du service.".into()
    })
}
fn grant(v: Value) -> Result<Grant, String> {
    let token = v["access_token"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or("Autorisation invalide ou expirée. Reconnecte le compte.")?
        .into();
    let renewal = v["refresh_token"].as_str().map(|s| Renewal {
        refresh: s.into(),
        expires: now() + v["expires_in"].as_u64().unwrap_or(28800),
    });
    Ok(Grant { token, renewal })
}
pub async fn refresh(key: &str) -> Result<Grant, String> {
    grant(
        post(
            "https://github.com/login/oauth/access_token",
            json!({"client_id":github_id()?,"grant_type":"refresh_token","refresh_token":key}),
        )
        .await?,
    )
}
impl Challenge {
    pub async fn start(server: Option<String>) -> Result<Self, String> {
        let server = server.map(|s| s.trim().trim_end_matches('/').to_owned());
        let v = if let Some(base) = &server {
            let origin = https_origin(base)?;
            if !base.eq_ignore_ascii_case(&origin) || origin == "https://github.com" {
                return Err(
                    "Saisis uniquement l’adresse HTTPS de ton serveur GitNook, sans chemin.".into(),
                );
            }
            let res = client()?
                .get(format!("{base}/api/health"))
                .send()
                .await
                .map_err(network)?;
            if !res.status().is_success() {
                return Err("Impossible de vérifier GitNook. Vérifie l’adresse et la disponibilité du serveur.".into());
            }
            let info: Value = res
                .json()
                .await
                .map_err(|_| "Cette adresse ne renvoie pas une réponse GitNook.")?;
            if info["service"] != "gitnook" {
                return Err("Vérifie l’adresse de ton instance GitNook.".into());
            }
            if info["device_flow"] != true {
                return Err("Mets à jour ce serveur GitNook pour utiliser le navigateur. En attendant, utilise un jeton personnel.".into());
            }
            post(&format!("{base}/api/device/code"), json!({})).await?
        } else {
            post(
                "https://github.com/login/device/code",
                json!({"client_id":github_id()?}),
            )
            .await?
        };
        let code = v["user_code"]
            .as_str()
            .ok_or(
                "Connexion par navigateur indisponible. Vérifie l’activation du flux par appareil.",
            )?
            .into();
        let device = v["device_code"]
            .as_str()
            .ok_or("Autorisation incomplète.")?
            .into();
        Ok(Self {
            server,
            code,
            device,
            interval: v["interval"].as_u64().unwrap_or(5).clamp(5, 60),
            deadline: Instant::now()
                + Duration::from_secs(v["expires_in"].as_u64().unwrap_or(600).min(1800)),
        })
    }
    pub async fn poll(&mut self) -> Result<Option<Grant>, String> {
        if self.deadline <= Instant::now() {
            return Err("Le code a expiré. Relance la connexion.".into());
        }
        let v = if let Some(base) = &self.server {
            post(
                &format!("{base}/api/device/token"),
                json!({"device_code":self.device}),
            )
            .await?
        } else {
            post(
                "https://github.com/login/oauth/access_token",
                json!({
                    "client_id": github_id()?,
                    "device_code": self.device,
                    "grant_type": "urn:ietf:params:oauth:grant-type:device_code"
                }),
            )
            .await?
        };
        match v["error"].as_str() {
            Some("authorization_pending") => Ok(None),
            Some("slow_down") => {
                self.interval += 5;
                Ok(None)
            }
            Some("access_denied") => {
                Err("Autorisation refusée. Choisis un autre compte ou recommence.".into())
            }
            Some("expired_token") => Err("Code expiré. Relance la connexion.".into()),
            _ => grant(v).map(Some),
        }
    }
}
