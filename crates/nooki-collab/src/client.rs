//! An authenticated action always follows an unauthenticated version check.
use crate::{err, Result, PROTOCOL};
use reqwest::Url;
use serde_json::{json, Value};

pub fn endpoint(origin: &str) -> Result<Url> {
    let url = Url::parse(origin).map_err(err)?;
    if url.origin().ascii_serialization() != origin
        || !(url.scheme() == "https"
            || (url.scheme() == "http" && url.host_str() == Some("127.0.0.1")))
    {
        return Err(
            "Indique une origine HTTPS sans chemin, ou http://127.0.0.1:7490 en local.".into(),
        );
    }
    Ok(url)
}

pub struct Client {
    http: reqwest::Client,
    actions: Url,
    wait_url: Url,
}

impl Client {
    pub async fn connect(origin: &str) -> Result<Self> {
        let base = endpoint(origin)?;
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(12))
            .build()
            .map_err(err)?;
        let response = http
            .get(base.join("/api/v1/capabilities").map_err(err)?)
            .send()
            .await
            .map_err(|_| "Serveur indisponible")?;
        if !response.status().is_success() {
            return Err("Réponse incompatible".into());
        }
        let info: Value = response.json().await.map_err(|_| "Réponse incompatible")?;
        if info["protocol"] != PROTOCOL {
            return Err("Protocole incompatible".into());
        }
        Ok(Self {
            http,
            actions: base.join("/api/v1/actions").map_err(err)?,
            wait_url: base.join("/api/v1/wait").map_err(err)?,
        })
    }
    pub async fn wait_for_change(
        &self,
        token: &str,
        project: &str,
        cursor: &str,
    ) -> Result<String> {
        let response = self
            .http
            .post(self.wait_url.clone())
            .timeout(std::time::Duration::from_secs(55))
            .bearer_auth(token)
            .json(&json!({
                "protocol": PROTOCOL,
                "project": project,
                "cursor": cursor,
            }))
            .send()
            .await
            .map_err(|_| "Serveur indisponible")?;
        if !response.status().is_success() {
            return Err("Session expirée".into());
        }
        let reply: Value = response.json().await.map_err(|_| "Réponse incompatible")?;
        Ok(reply["signal"].as_str().unwrap_or("idle").to_owned())
    }
    pub async fn request(&self, token: &str, mut body: Value) -> Result<Value> {
        if !body.is_object() {
            return Err("Requête invalide".into());
        }
        body["protocol"] = json!(PROTOCOL);
        let response = self
            .http
            .post(self.actions.clone())
            .bearer_auth(token)
            .json(&body)
            .send()
            .await
            .map_err(|_| "Serveur indisponible")?;
        let ok = response.status().is_success();
        let reply: Value = response.json().await.map_err(|_| "Réponse incompatible")?;
        if !ok {
            return Err(reply["error"].as_str().unwrap_or("Requête refusée").into());
        }
        Ok(reply)
    }
}
