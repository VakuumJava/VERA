#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod backend;
mod dropped;
use backend::{Backend, Connection};
use dropped::{read_dropped, Dropped};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{Emitter, Manager};

#[cfg(target_os = "linux")]
fn style_native_menu() {
    use gtk::prelude::{CssProviderExt, GtkSettingsExt};
    if let Some(settings) = gtk::Settings::default() {
        // File dialogs and drop-down lists follow the GTK theme. A theme that is
        // configured but not installed falls back to a light one without a dark
        // variant. Adwaita is built into GTK. High contrast stays as chosen.
        let chosen = settings.gtk_theme_name().unwrap_or_default();
        if !chosen.starts_with("HighContrast") {
            settings.set_gtk_theme_name(Some("Adwaita"));
        }
        settings.set_gtk_application_prefer_dark_theme(true);
    }
    // Some GTK themes keep a light menu bar even when dark mode is preferred.
    let Some(screen) = gtk::gdk::Screen::default() else {
        return;
    };
    let provider = gtk::CssProvider::new();
    if let Err(error) = provider.load_from_data(include_bytes!("menu.css")) {
        eprintln!("Using the system menu theme: {error}");
        return;
    }
    gtk::StyleContext::add_provider_for_screen(
        &screen,
        &provider,
        gtk::STYLE_PROVIDER_PRIORITY_APPLICATION,
    );
}

#[tauri::command]
async fn connection_info(app: tauri::AppHandle) -> Result<Connection, String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<Backend>().wait_ready())
        .await
        .map_err(|e| e.to_string())?
}

#[derive(serde::Deserialize)]
#[serde(untagged)]
enum Document {
    Text(String),
    // A whole patched binary. One string is far smaller than a JSON number list.
    Encoded { base64: String },
}

const DOCUMENT_LIMIT: usize = 192 * 1024 * 1024;

impl Document {
    fn into_bytes(self) -> Result<Vec<u8>, String> {
        use base64::Engine;
        let content = match self {
            Document::Text(text) => text.into_bytes(),
            Document::Encoded { base64 } => base64::engine::general_purpose::STANDARD
                .decode(base64)
                .map_err(|_| "The document could not be decoded".to_string())?,
        };
        if content.len() > DOCUMENT_LIMIT {
            return Err("Document exceeds the export size limit".into());
        }
        Ok(content)
    }
}

#[tauri::command]
async fn save_document(name: String, content: Document) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let content = content.into_bytes()?;
        let filename = std::path::Path::new(&name)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("vera-export.txt");
        if let Some(path) = rfd::FileDialog::new().set_file_name(filename).save_file() {
            std::fs::write(&path, content).map_err(|e| e.to_string())?;
            Ok(Some(path.to_string_lossy().into_owned()))
        } else {
            Ok(None)
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

fn main() {
    // GTK's Wayland app_id / X11 class must match the bundled VERA.desktop.
    // Otherwise WSLg cannot resolve the owl and displays its default Linux icon.
    #[cfg(target_os = "linux")]
    {
        // On WSL, GPU rasterization in WebKitGTK can leave triangles across
        // borders and text fields. Keep compositing enabled for responsive
        // typing. Set the process default before GTK or worker threads start.
        if std::env::var_os("WSL_DISTRO_NAME").is_some()
            && std::env::var_os("WEBKIT_SKIA_ENABLE_CPU_RENDERING").is_none()
        {
            std::env::set_var("WEBKIT_SKIA_ENABLE_CPU_RENDERING", "1");
        }
        glib::set_prgname(Some("VERA"));
        glib::set_application_name("VERA");
    }
    tauri::Builder::default()
        .manage(Dropped::default())
        .on_window_event(|window, event| {
            // Runs before the page hears about the drop.
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                window.state::<Dropped>().replace(paths);
            }
        })
        .setup(|app| {
            #[cfg(target_os = "linux")]
            style_native_menu();
            let import =
                MenuItem::with_id(app, "import", "Import binary…", true, Some("CmdOrCtrl+O"))?;
            let project = MenuItem::with_id(
                app,
                "project",
                "New project…",
                true,
                Some("CmdOrCtrl+Shift+N"),
            )?;
            let quit = MenuItem::with_id(app, "quit", "Quit VERA", true, Some("CmdOrCtrl+Q"))?;
            let file = Submenu::with_items(
                app,
                "File",
                true,
                &[
                    &import,
                    &project,
                    &PredefinedMenuItem::separator(app)?,
                    &quit,
                ],
            )?;
            let search = MenuItem::with_id(
                app,
                "search",
                "Search / Go to address…",
                true,
                Some("CmdOrCtrl+K"),
            )?;
            let fullscreen =
                MenuItem::with_id(app, "fullscreen", "Toggle full screen", true, Some("F11"))?;
            let view = Submenu::with_items(app, "View", true, &[&search, &fullscreen])?;
            let menu = Menu::with_items(app, &[&file, &view])?;
            app.set_menu(menu)?;
            app.on_menu_event(|app, event| {
                if event.id().as_ref() == "quit" {
                    // Give the editor the same chance to protect unsaved
                    // source as it gets from the window manager's close button.
                    if let Some(window) = app.get_webview_window("main") {
                        if let Err(error) = window.close() {
                            eprintln!("Unable to request close: {error}");
                        }
                    } else {
                        app.exit(0);
                    }
                    return;
                }
                if event.id().as_ref() == "fullscreen" {
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.set_fullscreen(!window.is_fullscreen().unwrap_or(false));
                    }
                    return;
                }
                let _ = app.emit("vera-menu", event.id().as_ref());
            });
            let backend = Backend::launch(app.handle()).map_err(std::io::Error::other)?;
            app.manage(backend);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            connection_info,
            save_document,
            read_dropped
        ])
        .build(tauri::generate_context!())
        .expect("Unable to launch VERA")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(backend) = app.try_state::<Backend>() {
                    backend.stop();
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::Document;

    #[test]
    fn documents_arrive_as_text_or_encoded_bytes() {
        let text = Document::Text("notes\n".into());
        assert_eq!(text.into_bytes().unwrap(), b"notes\n");
        let binary = Document::Encoded {
            base64: "f0VMRgD/".into(),
        };
        assert_eq!(binary.into_bytes().unwrap(), b"\x7fELF\0\xff");
        let broken = Document::Encoded {
            base64: "not base64".into(),
        };
        assert!(broken.into_bytes().is_err());
    }
}
