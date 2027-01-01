fn main() {
    println!("cargo:rerun-if-changed=icons/icon.png");
    println!("cargo:rerun-if-changed=icons/icon.icns");
    println!("cargo:rerun-if-changed=icons/icon.ico");
    println!("cargo:rerun-if-changed=icons/128x128@2x.png");
    println!("cargo:rerun-if-changed=permissions/roles.json");
    if let Some(specs) = mingw_specs() {
        let windows =
            tauri_build::WindowsAttributes::new().app_manifest(include_str!("windows.manifest"));
        tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
            .expect("Tauri build failed");
        println!("cargo:rustc-link-arg=-specs={}", specs.display());
    } else {
        tauri_build::build()
    }
}

// Recent MinGW GCC drivers append a second RT_MANIFEST (ID 1) to every
// executable. Keep the driver's other startup/termination objects intact.
fn mingw_specs() -> Option<std::path::PathBuf> {
    let target = std::env::var("TARGET").ok()?;
    let arch = target.strip_suffix("-pc-windows-gnu")?;
    let driver = std::env::var_os("RUSTC_LINKER")
        .unwrap_or_else(|| format!("{arch}-w64-mingw32-gcc").into());
    let output = std::process::Command::new(driver)
        .arg("-dumpspecs")
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let specs = std::str::from_utf8(&output.stdout).ok()?;
    let rule = specs
        .lines()
        .skip_while(|line| *line != "*endfile:")
        .nth(1)?;
    const DEFAULT_MANIFEST: &str = "%{!shared:%:if-exists(default-manifest.o%s)}";
    if !rule.contains(DEFAULT_MANIFEST) {
        return None;
    }
    let path = std::path::PathBuf::from(std::env::var_os("OUT_DIR")?).join("nooki.specs");
    let endfile = rule.replace(DEFAULT_MANIFEST, "");
    std::fs::write(&path, format!("*endfile:\n{endfile}\n\n")).expect("write MinGW specs");
    Some(path)
}
