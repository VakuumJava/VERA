{ pkgs, lite }:
let
  inherit (pkgs) lib stdenv;
  # Every stage gets its own list of immutable dependencies. A compiled
  # program runs with the native libraries only, without its compiler.
  closure = packages:
    let paths = pkgs.closureInfo {
      rootPaths = [ pkgs.util-linuxMinimal stdenv.cc.cc.lib ] ++ packages;
    };
    in "${paths}/store-paths";
  cc = with pkgs; [ stdenv.cc binutils coreutils bash gnused gnugrep ];
in
pkgs.runCommand "vera-solver-tools" {} ''
  mkdir -p "$out"
  cd "$out"
  ln -s ${pkgs.bubblewrap}/bin/bwrap bwrap
  ln -s ${pkgs.util-linuxMinimal}/bin/prlimit prlimit
  ln -s ${pkgs.libseccomp.lib}/lib/libseccomp.so.2 libseccomp.so.2
  ln -s ${stdenv.cc.cc.lib}/lib cxx-libs
  ln -s ${pkgs.python3}/bin/python3 python3
  ln -s ${closure [ pkgs.python3 ]} python.paths
  ${lib.optionalString (!lite) ''
    ln -s ${stdenv.cc}/bin/gcc gcc
    ln -s ${stdenv.cc}/bin/g++ g++
    ln -s ${pkgs.rustc}/bin/rustc rustc
    ln -s ${pkgs.nodejs_22}/bin/node node
    ln -s ${pkgs.lua5_4}/bin/lua lua
    ln -s ${pkgs.jdk21.home}/bin/java java
    echo "${lib.makeBinPath cc}" > compiler-path
    ln -s ${closure cc} c.paths
    ln -s c.paths cpp.paths
    ln -s ${closure (cc ++ [ pkgs.rustc ])} rust.paths
    ln -s ${closure []} native.paths
    ln -s ${closure [ pkgs.nodejs_22 ]} javascript.paths
    ln -s ${closure [ pkgs.lua5_4 ]} lua.paths
    ln -s ${closure [ pkgs.jdk21 ]} java.paths
  ''}
  for link in *; do
    test -e "$link" || { echo "Missing solver component $link" >&2; exit 1; }
  done
''
