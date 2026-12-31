use nooki_collab::{replica::Store, Record, PROTOCOL};
use nooki_server::{start, Database};
use serde_json::{json, Value};
use std::time::Instant;

#[tokio::test]
async fn durable_queue_to_embedded_server_and_restored_instance() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("host");
    let source = start(&dir, "127.0.0.1:0".parse().unwrap(), None)
        .await
        .unwrap();
    let (owner, project) = {
        let mut db = source.db.lock().unwrap();
        let owner = db.owner_session().unwrap();
        let created = db
            .action(
                &owner,
                json!({"action":"create","team":"T","name":"Board","rights":{"ticket":4}}),
            )
            .unwrap();
        (owner, created["project"].as_str().unwrap().to_string())
    };
    source.shutdown().await.unwrap();
    let dbfile = tmp.path().join("local.sqlite");
    let scope = ["host", "owner", project.as_str()];
    let mut timings = vec![];
    {
        let mut store = Store::open(&dbfile).unwrap();
        for index in 0..100 {
            let record:Record=serde_json::from_value(json!({"id":index.to_string(),"revision":0,"kind":"ticket","fields":{"title":format!("Item {index}"),"description":"x".repeat(256)}})).unwrap();
            let start = Instant::now();
            store.update(scope, |r| r.edit(record, vec![])).unwrap();
            timings.push(start.elapsed());
        }
    }
    timings.sort();
    let mut store = Store::open(&dbfile).unwrap();
    let server = start(&dir, "127.0.0.1:0".parse().unwrap(), None)
        .await
        .unwrap();
    let http = reqwest::Client::new();
    let clock = Instant::now();
    let mut accepted = 0;
    loop {
        let batch = store.update(scope, |r| Ok(r.dispatch(0, false))).unwrap();
        if batch.is_empty() {
            break;
        }
        for change in batch {
            let send = || {
                http.post(format!("{}/api/v1/actions",server.origin)).bearer_auth(&owner)
            .json(&json!({"protocol":PROTOCOL,"action":"apply","project":project,"change":change})).send()
            };
            let result = send()
                .await
                .unwrap()
                .error_for_status()
                .unwrap()
                .json::<Value>()
                .await
                .unwrap();
            assert_eq!(result["status"], "accepted");
            if accepted == 0 {
                let retry = send().await.unwrap().json::<Value>().await.unwrap();
                assert_eq!(retry, result);
            }
            store
                .update(scope, |r| {
                    r.finish(&change.key, serde_json::from_value(result).unwrap())
                })
                .unwrap();
            accepted += 1;
        }
    }
    let elapsed = clock.elapsed();
    assert_eq!(accepted, 100);
    let expected = store
        .update(scope, |r| {
            assert!(r.pending.is_empty());
            Ok(r.confirmed.clone())
        })
        .unwrap();
    assert_eq!(expected.len(), 100);
    server.shutdown().await.unwrap();
    let file = tmp.path().join("backup");
    let dst = tmp.path().join("restored");
    Database::open(&dir).unwrap().backup(&file).unwrap();
    let clock = Instant::now();
    Database::restore(&file, &dst).unwrap();
    let duration = clock.elapsed();
    let mut restored = Database::open(&dst).unwrap();
    let token = restored.owner_session().unwrap();
    let mut second = Store::open(&tmp.path().join("second.sqlite")).unwrap();
    let mut cursor = String::new();
    loop {
        let response = restored
            .action(
                &token,
                json!({"action":"changes","project":project,"cursor":cursor}),
            )
            .unwrap();
        let page = serde_json::from_value(response["page"].clone()).unwrap();
        cursor = second
            .update(scope, |r| {
                r.receive(&project, page)?;
                Ok(r.cursor.clone())
            })
            .unwrap();
        if response["more"] != true {
            break;
        }
    }
    assert_eq!(
        second.update(scope, |r| Ok(r.confirmed.clone())).unwrap(),
        expected
    );
    println!(
        "100 tickets: queue p95 {:?}, resume {:?}, restore {:?}, backup {} bytes",
        timings[94],
        elapsed,
        duration,
        file.metadata().unwrap().len()
    );
}
