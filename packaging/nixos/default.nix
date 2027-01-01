{
  lite ? false,
  pkgs ? import (builtins.fetchTarball {
    url = "https://releases.nixos.org/nixos/26.05/nixos-26.05.15995.30b364446a7a/nixexprs.tar.xz";
    sha256 = "sha256-Gv9NjpST8mwsa52S0feJQW3beObVV/juYfvHy63J7t8=";
  }) { config = {}; overlays = []; },
}:

let
  inherit (pkgs) lib stdenv;
  desktopLibs = with pkgs; [
    webkitgtk_4_1 gtk3 cairo gdk-pixbuf libsoup_3 glib stdenv.cc.cc.lib
  ];
  gstPlugins = lib.makeSearchPath "lib/gstreamer-1.0" [
    (lib.getLib pkgs.gst_all_1.gstreamer)
    (lib.getLib pkgs.gst_all_1.gst-plugins-base)
  ];
  tools = import ./solver.nix { inherit pkgs lite; };
  desktopItem = pkgs.makeDesktopItem {
    name = "VERA";
    desktopName = "VERA";
    exec = "vera";
    icon = "vera";
    categories = [ "Development" ];
    startupWMClass = "VERA";
  };
in
assert lib.assertMsg (stdenv.hostPlatform.system == "x86_64-linux")
  "This VERA archive is for x86_64-linux.";
pkgs.stdenvNoCC.mkDerivation {
  pname = if lite then "vera-lite" else "vera";
  version = "0.1.1";
  src = ./app;
  dontUnpack = true;
  # Both executables have embedded resources. Do not strip or patch the
  # supplied ELF examples and Python extensions in a recursive fixup.
  dontStrip = true;
  dontPatchELF = true;
  dontPatchShebangs = true;
  dontWrapGApps = true;
  nativeBuildInputs = with pkgs; [ patchelf wrapGAppsHook3 ];
  buildInputs = desktopLibs ++ [ pkgs.glib-networking pkgs.gsettings-desktop-schemas ];

  installPhase = ''
    runHook preInstall
    root="$out/lib/vera"
    mkdir -p "$root" "$out/bin"
    cp -r "$src"/. "$root/"
    chmod -R u+w "$root"
    service="$root/resources/vera-analysis"
    patchelf --set-interpreter "${stdenv.cc.bintools.dynamicLinker}" \
      --set-rpath "${lib.makeLibraryPath desktopLibs}" "$root/vera-desktop"
    patchelf --set-interpreter "${stdenv.cc.bintools.dynamicLinker}" \
      --set-rpath "${lib.makeLibraryPath [ pkgs.zlib ]}" "$service/vera-analysis"

    # PyInstaller prepends _internal to the child's library path. Make
    # extensions use the same C++ runtime as the Nix toolchain.
    for library in libstdc++.so.6 libgcc_s.so.1; do
      ln -sfn "${stdenv.cc.cc.lib}/lib/$library" "$service/_internal/$library"
    done
    ln -s "${tools}" "$service/nix-tools"
    install -Dm644 "$root/vera.png" "$out/share/icons/hicolor/128x128/apps/vera.png"
    install -Dm644 ${desktopItem}/share/applications/VERA.desktop "$out/share/applications/VERA.desktop"
    runHook postInstall
  '';

  preFixup = ''
    # WebKit uses appsink. A minimal desktop may not export any plugin paths.
    gappsWrapperArgs+=(--prefix GST_PLUGIN_SYSTEM_PATH_1_0 : "${gstPlugins}")
    ${lib.optionalString (!lite) ''
      gappsWrapperArgs+=(--prefix PATH : "${lib.makeBinPath [ pkgs.jdk21 pkgs.coreutils ]}")
    ''}
    makeWrapper "$out/lib/vera/vera-desktop" "$out/bin/vera" "''${gappsWrapperArgs[@]}"
  '';
  meta = {
    description = "Local reverse engineering workbench";
    license = [ lib.licenses.mit lib.licenses.gpl2Only ];
    platforms = [ "x86_64-linux" ];
    mainProgram = "vera";
  };
}
