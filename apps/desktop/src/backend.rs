use rand::{rngs::OsRng, RngCore};
use serde::Serialize;
use std::{
    io::Write,
    net::{TcpListener, TcpStream},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::Manager;

#[derive(Clone, Serialize)]
pub struct Connection {
    pub url: String,
    pub token: String,
    pub data_dir: String,
}
pub struct Backend {
    child: Mutex<Option<Child>>,
    pub connection: Connection,
}

#[cfg(target_os = "linux")]
fn bind_service_to_desktop(command: &mut Command) {
    use std::os::unix::process::CommandExt;
    let owner = std::process::id() as libc::pid_t;
    // The normal quit path uses the shutdown endpoint. If the desktop dies
    // before it can run cleanup, let the service handle SIGTERM instead.
    // SAFETY: The child hook only makes direct Linux calls and returns raw
    // OS errors. It does not allocate, log or take locks between fork and exec.
    unsafe {
        command.pre_exec(move || {
            if libc::prctl(
                libc::PR_SET_PDEATHSIG,
                libc::SIGTERM as libc::c_ulong,
                0usize,
                0usize,
                0usize,
            ) == -1
            {
                return Err(std::io::Error::last_os_error());
            }
            // The parent could have exited between fork and prctl.
            if libc::getppid() != owner {
                return Err(std::io::Error::from_raw_os_error(libc::ESRCH));
            }
            Ok(())
        });
    }
}

#[cfg(windows)]
fn portable_engines(command: &mut Command, root: &std::path::Path) -> Result<(), String> {
    // A user may place their own licensed IDA Pro 9.5 distribution under
    // resources/engines/ida. VERA never redistributes IDA. Without that folder
    // the service reads IDA_INSTALL_DIR or IDADIR from the user's environment.
    let candidates = [root.join("resources/engines/ida"), root.join("engines/ida")];
    let valid = candidates.iter().find(|ida| {
        ida.join("idalib/python/idapro/__init__.py").is_file()
            && ["libidalib.so", "idalib.dll", "libidalib.dylib"]
                .iter()
                .any(|name| ida.join(name).is_file())
    });
    if let Some(ida) = valid {
        command.env("IDA_INSTALL_DIR", ida);
    }
    Ok(())
}

// A development window runs the service from this source tree, so a change needs no packaging.
fn development_service() -> Option<Command> {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let python = std::env::var_os("VERA_PYTHON")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            root.join(if cfg!(windows) {
                ".venv/Scripts/python.exe"
            } else {
                ".venv/bin/python"
            })
        });
    if !python.is_file() {
        return None;
    }
    let mut command = Command::new(python);
    command
        .args(["-m", "vera"])
        .env("PYTHONPATH", root.join("services/analysis"))
        .current_dir(root);
    Some(command)
}

fn runtime(app: &tauri::AppHandle) -> Result<Command, String> {
    if cfg!(debug_assertions) {
        if let Some(command) = development_service() {
            return Ok(command);
        }
    }
    let executable = std::env::current_exe().map_err(|e| e.to_string())?;
    let directory = executable.parent().ok_or("Missing desktop directory")?;
    #[cfg(windows)]
    {
        // The embedded distribution has a private ._pth and ignores user Python
        // packages. Use this same interpreter for spawned analysis workers.
        let python = directory.join("resources/python");
        if python.join("python.exe").is_file() {
            let mut cmd = Command::new(python.join("python.exe"));
            cmd.current_dir(python)
                .args(["-I", "-B", "-X", "utf8", "-m", "vera"]);
            portable_engines(&mut cmd, directory)?;
            return Ok(cmd);
        }
    }
    let resources = app
        .path()
        .resource_dir()
        .unwrap_or_else(|_| directory.to_owned());
    let filename = if cfg!(windows) {
        "vera-analysis.exe"
    } else {
        "vera-analysis"
    };
    let candidates = [
        resources.join("resources/vera-analysis").join(filename),
        directory.join("resources/vera-analysis").join(filename),
    ];
    for path in candidates {
        if path.is_file() {
            let mut cmd = Command::new(&path);
            cmd.current_dir(path.parent().unwrap());
            #[cfg(windows)]
            portable_engines(&mut cmd, directory)?;
            return Ok(cmd);
        }
    }
    Err("The bundled VERA analysis runtime is missing. Reinstall VERA or rebuild with npm run desktop:build.".into())
}

impl Backend {
    pub fn launch(app: &tauri::AppHandle) -> Result<Self, String> {
        // An engine with a database directory may reject a dot-prefixed path.
        // Keep the Linux data directory directly under the home folder.
        let data = if let Some(root) = std::env::var_os("VERA_DATA_DIR") {
            PathBuf::from(root)
        } else if cfg!(target_os = "linux") {
            app.path()
                .home_dir()
                .map_err(|e| e.to_string())?
                .join("VERA")
        } else if cfg!(windows) {
            // In a relocated profile the roaming known folder can be missing.
            // Follow the user's APPDATA setting before querying the shell.
            match std::env::var_os("APPDATA")
                .map(PathBuf::from)
                .filter(|p| p.is_absolute())
            {
                Some(path) => path.join(&app.config().identifier),
                None => app.path().app_data_dir().map_err(|e| e.to_string())?,
            }
        } else {
            app.path().app_data_dir().map_err(|e| e.to_string())?
        };
        std::fs::create_dir_all(&data).map_err(|e| e.to_string())?;
        let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        drop(listener);
        let mut random = [0u8; 32];
        OsRng.fill_bytes(&mut random);
        let token: String = random.iter().map(|b| format!("{b:02x}")).collect();
        let mut command = runtime(app)?;
        let logfile = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(data.join("analysis.log"))
            .map_err(|e| e.to_string())?;
        command
            .env("VERA_TOKEN", &token)
            .env("VERA_PORT", port.to_string())
            .env("VERA_DATA_DIR", &data)
            .stdin(Stdio::null())
            .stdout(Stdio::from(logfile.try_clone().map_err(|e| e.to_string())?))
            .stderr(Stdio::from(logfile));
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        #[cfg(target_os = "linux")]
        bind_service_to_desktop(&mut command);
        // Spawn on the window thread (which owns the Linux parent-death
        // signal), then let the webview paint while Python starts up.
        let child = command.spawn().map_err(|e| e.to_string())?;
        Ok(Self {
            child: Mutex::new(Some(child)),
            connection: Connection {
                url: format!("http://127.0.0.1:{port}"),
                token,
                data_dir: data.to_string_lossy().into_owned(),
            },
        })
    }

    pub fn wait_ready(&self) -> Result<Connection, String> {
        let address = self.connection.url.trim_start_matches("http://");
        let deadline = Instant::now() + Duration::from_secs(45);
        loop {
            {
                let mut guard = self.child.lock().expect("backend lock");
                let child = guard.as_mut().ok_or("Analysis service was stopped")?;
                if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
                    return Err(format!(
                        "Analysis runtime exited: {status}. See {}/analysis.log",
                        self.connection.data_dir
                    ));
                }
            }
            if TcpStream::connect(address).is_ok() {
                return Ok(self.connection.clone());
            }
            if Instant::now() > deadline {
                return Err("Analysis service startup exceeded 45 seconds".into());
            }
            std::thread::sleep(Duration::from_millis(40));
        }
    }
    pub fn stop(&self) {
        if let Some(mut child) = self.child.lock().expect("backend lock").take() {
            let address = self.connection.url.trim_start_matches("http://");
            if let Ok(mut stream) = TcpStream::connect(address) {
                let _ = stream.set_write_timeout(Some(Duration::from_secs(1)));
                let request=format!("POST /api/shutdown HTTP/1.1\r\nHost: {address}\r\nAuthorization: Bearer {}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",self.connection.token);
                let _ = stream.write_all(request.as_bytes());
            } else {
                // The user can quit during early startup, before the shutdown
                // route exists and before the service can accept analysis jobs.
                let _ = child.kill();
            }
            let deadline = Instant::now() + Duration::from_secs(8);
            while Instant::now() < deadline && matches!(child.try_wait(), Ok(None)) {
                std::thread::sleep(Duration::from_millis(100));
            }
            if matches!(child.try_wait(), Ok(None)) {
                let _ = child.kill();
            }
            let _ = child.wait();
        }
    }
}
impl Drop for Backend {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;

    #[test]
    fn service_receives_termination_on_owner_exit() {
        use std::os::unix::process::ExitStatusExt;
        // On Linux the owner is the thread which spawned the child. Ending
        // that thread exercises signal delivery without killing the test runner.
        let mut child = std::thread::spawn(|| {
            let mut probe = Command::new("/bin/sleep");
            probe.arg("30");
            bind_service_to_desktop(&mut probe);
            probe.spawn().unwrap()
        })
        .join()
        .unwrap();
        let deadline = Instant::now() + Duration::from_secs(4);
        loop {
            if let Some(status) = child.try_wait().unwrap() {
                assert_eq!(status.signal(), Some(libc::SIGTERM));
                break;
            }
            if Instant::now() >= deadline {
                let _ = child.kill();
                let _ = child.wait();
                panic!("The child remained alive after its owner exited");
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    }
}
