"""Build a relocatable x64 CPython for the desktop quote worker. No MT5 login needed."""
import importlib.metadata as metadata
import json
import os
from pathlib import Path
import shutil
import sys
import sysconfig
from zipfile import ZipFile, ZIP_STORED

ROOT = Path(__file__).resolve().parent.parent
STAGE = ROOT / "src-tauri" / "standalone-dist"
OUT = STAGE / "mt5-runtime"
BASE = Path(sys.base_prefix)
ABI = f"python{sys.version_info.major}{sys.version_info.minor}"


def copy_file(source, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)


def copy_python():
    if sys.platform != "win32" or sysconfig.get_platform() != "win-amd64":
        raise RuntimeError("Build with x64 CPython for Windows")
    if sysconfig.get_config_var("Py_GIL_DISABLED"):
        raise RuntimeError("Use the standard CPython build, not free-threaded Python")
    for name in ("python.exe", "python3.dll", ABI + ".dll", "LICENSE.txt", "vcruntime140.dll"):
        copy_file(BASE / name, OUT / name)
    for dll in BASE.glob("vcruntime140_*.dll"):
        copy_file(dll, OUT / dll.name)

    for file in (BASE / "DLLs").iterdir():
        if file.suffix.lower() not in {".pyd", ".dll"}:
            continue
        if file.name.lower().startswith(("_test", "_ctypes_test", "_tkinter", "tcl", "tk8")):
            continue
        copy_file(file, OUT / "DLLs" / file.name)

    # Only stdlib sources. Do not copy pip, user packages, venv launchers or caches.
    lib = BASE / "Lib"
    excluded = {"test", "tests", "site-packages", "ensurepip", "venv", "idlelib",
                "tkinter", "turtledemo", "__pycache__", "dist-packages"}
    with ZipFile(OUT / (ABI + ".zip"), "w", compression=ZIP_STORED) as archive:
        for folder, dirs, files in os.walk(lib):
            dirs[:] = sorted(d for d in dirs if d.lower() not in excluded
                             and not (Path(folder) / d).is_symlink()
                             and not os.path.isjunction(Path(folder) / d))
            for name in sorted(files):
                source = Path(folder) / name
                if name.endswith(".py") and not source.is_symlink():
                    archive.write(source, source.relative_to(lib).as_posix())

    # Relative entries only. Do not enable site, .pth hooks, registry or user PYTHONPATH.
    (OUT / (ABI + "._pth")).write_text(
        f"{ABI}.zip\n.\nDLLs\nLib\\site-packages\n", encoding="ascii"
    )


def copy_distribution(name):
    dist = metadata.distribution(name)
    base = Path(dist.locate_file("")).resolve()
    allowed = {name.lower(), name.lower() + ".libs"}
    # Use the installed wheel manifest instead of bundling the developer's entire venv.
    for entry in dist.files or ():
        top = entry.parts[0].lower()
        if top.endswith(".dist-info"):
            if entry.name not in {"METADATA", "WHEEL"} and "license" not in str(entry).lower():
                continue
        elif top not in allowed:
            continue
        if ".." in entry.parts or entry.is_absolute() or any(
            part in {"__pycache__", "tests", "test"} for part in entry.parts
        ) or entry.suffix in {".pyc", ".pyo"}:
            continue
        source = Path(dist.locate_file(entry)).resolve()
        if not source.is_relative_to(base):
            raise RuntimeError(f"Invalid wheel path: {entry}")
        copy_file(source, OUT / "Lib" / "site-packages" / Path(entry))
    return dist.version


def main():
    if not (STAGE / "server.js").is_file() or STAGE.resolve() != STAGE:
        raise RuntimeError("Expected a clean Tauri standalone-dist directory")
    if OUT.exists():
        raise RuntimeError("Re-run npm run build:desktop to refresh the staging directory")
    copy_python()
    versions = {"python": sys.version.split()[0]}
    for name in ("numpy", "MetaTrader5"):
        versions[name] = copy_distribution(name)
    copy_file(ROOT / "scripts" / "mt5_quotes.py", STAGE / "scripts" / "mt5_quotes.py")
    (OUT / "versions.json").write_text(json.dumps(versions, indent=2), encoding="utf-8")
    print("Staged local MT5 runtime", versions)


if __name__ == "__main__":
    main()
