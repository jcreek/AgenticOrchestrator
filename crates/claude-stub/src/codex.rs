//! A stand-in for `codex`, so the @ui BDD suite never asks a real provider for usage.
//! It answers `codex app-server` with fixed plan limits and refuses anything else.

use std::io::{BufRead, stdin};
use std::process;

use serde_json::{Value, json};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.last().map(String::as_str) != Some("app-server") {
        eprintln!("stub codex: unsupported arguments {args:?}");
        process::exit(2);
    }
    for line in stdin().lock().lines().map_while(Result::ok) {
        let request: Value = serde_json::from_str(&line).unwrap_or_default();
        let result = match request["method"].as_str() {
            Some("initialize") => json!({}),
            Some("account/rateLimits/read") => json!({ "rateLimits": {
                "primary": { "usedPercent": 34, "windowDurationMins": 300, "resetsAt": 4_102_444_800_u64 },
                "secondary": null,
                "planType": "plus",
            }}),
            _ => continue,
        };
        println!("{}", json!({ "id": request["id"], "result": result }));
    }
}
