// Copied into an isolated diagnostic snapshot only. The inherited stdio is the only transport.
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};
use tauri::{App, Manager};
use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
use windows_core::PCWSTR;

#[derive(Deserialize)]
struct Request {
    id: u64,
    method: String,
    params: Value,
}

fn reply(id: u64, result: Result<Value, String>) {
    let response = match result {
        Ok(value) => json!({ "id": id, "result": value }),
        Err(error) => json!({ "id": id, "error": error }),
    };
    let mut stdout = io::stdout().lock();
    let _ = writeln!(stdout, "{response}");
    let _ = stdout.flush();
}

pub(crate) fn start(app: &App) {
    if std::env::var("SESSIONHUB_LATENCY_STDIO").as_deref() != Ok("1") {
        return;
    }
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    std::thread::spawn(move || {
        reply(0, Ok(json!({})));
        for line in io::stdin().lock().lines().map_while(Result::ok) {
            let Ok(request) = serde_json::from_str::<Request>(&line) else {
                continue;
            };
            let id = request.id;
            match request.method.as_str() {
                "Runtime.evaluate" | "Input.dispatchMouseEvent" | "Page.reload" | "Browser.getVersion" => {}
                "Harness.close" => {
                    let _ = window.close();
                    return;
                }
                _ => {
                    reply(id, Err("Unsupported probe method".into()));
                    continue;
                }
            }
            let method: Vec<_> = request.method.encode_utf16().chain([0]).collect();
            let params: Vec<_> = request.params.to_string().encode_utf16().chain([0]).collect();
            if let Err(error) = window.with_webview(move |webview| {
                let callback = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |status, content| {
                    reply(id, status.map_err(|error| error.to_string())
                        .and_then(|()| serde_json::from_str(&content).map_err(|error| error.to_string())));
                    Ok(())
                }));
                // This callback runs on WebView2's UI thread; both UTF-16 buffers live for the call.
                let result = unsafe {
                    webview.controller().CoreWebView2().and_then(|core| {
                        core.CallDevToolsProtocolMethod(PCWSTR(method.as_ptr()), PCWSTR(params.as_ptr()), &callback)
                    })
                };
                if let Err(error) = result {
                    reply(id, Err(error.to_string()));
                }
            }) {
                reply(id, Err(error.to_string()));
            }
        }
        let _ = window.close();
    });
}
