use std::{fs, io, path::Path};

fn main() -> io::Result<()> {
    // The bundle takes everything from this folder. A fresh checkout has nothing there until
    // `npm run desktop:build` packages the service, and Tauri refuses an empty pattern.
    let resources = Path::new("resources");
    if !resources.exists() {
        fs::create_dir(resources)?;
        fs::write(
            resources.join("README.txt"),
            "The packaged analysis service goes here.\n",
        )?;
    }
    tauri_build::build();
    Ok(())
}
