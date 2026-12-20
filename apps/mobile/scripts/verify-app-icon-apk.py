"""Verify the compiled Orion launcher contract before Release distribution."""
import argparse
import json
from pathlib import Path
import re
import runpy
import struct
import subprocess
import zipfile

SCRIPT = Path(__file__).resolve().parent
C = json.loads((SCRIPT.parent / "plugins/orion-app-icon-resources/contract.json").read_text(encoding="utf-8"))
LIBRARY = runpy.run_path(str(SCRIPT / "verify-library-exchange-apk.py"))
xml_tree, children, only, require, run = (LIBRARY[name] for name in ("xml_tree", "children", "only", "require", "run"))
MAIN = "android.intent.action.MAIN"
LAUNCHER = "android.intent.category.LAUNCHER"
MIME = LIBRARY["MIME"]
DENSITIES = {"mdpi": (48, 108), "hdpi": (72, 162), "xhdpi": (96, 216), "xxhdpi": (144, 324), "xxxhdpi": (192, 432)}
REFRESH_MARKER = "expo.modules.orionappicon.OrionLauncherRefreshMarker"
ONE_UI_HOME = "com.sec.android.app.launcher"


def resource_dump(dump):
    rows = list(re.finditer(r"^\s*resource (0x[0-9a-f]+) (\S+)[^\S\r\n]*(?:\r?$)", dump, re.M))
    resources = {}
    for index, row in enumerate(rows):
        tail = rows[index + 1].start() if index + 1 < len(rows) else len(dump)
        files = dict(re.findall(r"^\s*\(([^)]*)\) \(file\) (\S+)", dump[row.end():tail], re.M))
        resources[row[2]] = ("@" + row[1], files)
    return resources


def qualified(component):
    return C["package"] + component if component.startswith(".") else component


def launcher_filter(node):
    return any(child[1].get("name") == LAUNCHER for child in children(node, "category"))


def verify_manifest(dump, resources):
    root = only(xml_tree(dump), "Manifest root is ambiguous")
    require(root[0] == "manifest" and root[1].get("package") == C["package"], "Orion package changed")
    require(root[1].get("versionCode") == "60" and root[1].get("versionName") == "4.0.0", "Orion version changed")
    require(only(children(root, "uses-sdk"), "Missing uses-sdk")[1].get("minSdkVersion") == "24", "Android API floor changed")
    app = only(children(root, "application"), "Application is ambiguous")
    for prop, res in {"label": "string/app_name", "icon": "mipmap/ic_launcher", "roundIcon": "mipmap/ic_launcher_round"}.items():
        require(app[1].get(prop) == resources[res][0], f"Application-level {prop} changed")
    real = children(app, "activity")
    main = only([node for node in real if qualified(node[1].get("name", "")) == C["target"]], "MainActivity missing")
    require(main[1].get("exported") == "true" and main[1].get("enabled", "true") == "true" and
            main[1].get("launchMode") == "2", "MainActivity lifecycle contract changed")
    require(all(not launcher_filter(f) for node in real for f in children(node, "intent-filter")), "Unexpected direct launcher")
    require(any(d[1].get("scheme") == "orion" for f in children(main, "intent-filter") for d in children(f, "data")),
            "Orion deep link is absent")
    aliases = children(app, "activity-alias")
    require(len(aliases) == len(C["identities"]), "Expected exactly six aliases")
    for icon in C["identities"]:
        name = C["package"] + "." + icon["suffix"]
        alias = only([node for node in aliases if qualified(node[1].get("name", "")) == name], f"Alias missing: {name}")
        props = alias[1]
        require(qualified(props.get("targetActivity", "")) == C["target"] and
                props.get("label") == resources["string/app_name"][0] and props.get("exported") == "true" and
                props.get("enabled", "true") == str(icon["id"] == C["default"]).lower() and
                props.get("icon") == resources["mipmap/" + icon["icon"]][0], f"Alias attributes differ: {name}")
        expected = [("action", {"name": MAIN}, []), ("category", {"name": LAUNCHER}, [])]
        require(alias[2] == [("intent-filter", {}, expected)], f"Alias routes differ: {name}")
    mime_filters = [(owner, f) for owner in real + aliases for f in children(owner, "intent-filter")
                    if any(item[1].get("mimeType") == MIME for item in children(f, "data"))]
    require(len(mime_filters) == 2 and all(owner is main for owner, _ in mime_filters), "Library MIME routing changed")
    return {"aliasCount": len(aliases), "defaultAlias": C["default"], "realActivity": C["target"]}


def check_png(archive, path, side):
    with archive.open(path) as stream:
        header = stream.read(26)
    require(header[:16] == b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR" and len(header) == 26 and
            struct.unpack(">II", header[16:24]) == (side, side), f"Packaged PNG differs: {path}")


def verify_refresh_marker(dump):
    manifest = only(xml_tree(dump), "Manifest root is ambiguous")
    app = only(children(manifest, "application"), "Application is ambiguous")
    marker = only([entry for entry in children(app, "receiver") if entry[1].get("name") == REFRESH_MARKER],
                  "Private launcher refresh marker is missing or duplicated")
    require(marker[1].get("enabled") == "false" and marker[1].get("exported") == "false" and not marker[2],
            "Launcher refresh marker must default to disabled, be private and have no filters")
    require(any(pkg[1].get("name") == ONE_UI_HOME
                for query in children(manifest, "queries") for pkg in children(query, "package")),
            "One UI Home must be visible without broad package visibility")


def verify(apk, tools):
    aapt = tools / ("aapt2.exe" if (tools / "aapt2.exe").is_file() else "aapt2")
    dump_xml = lambda path: run(aapt, "dump", "xmltree", apk, "--file", path)
    resources = resource_dump(run(aapt, "dump", "resources", apk))
    manifest = dump_xml("AndroidManifest.xml")
    result = verify_manifest(manifest, resources)
    verify_refresh_marker(manifest)
    require("application-label:'Orion'" in run(aapt, "dump", "badging", apk).splitlines(), "Orion default label differs")
    background, background_files = resources["drawable/orion_app_icon_background"]
    require("" in background_files, "Opaque background resource missing")
    with zipfile.ZipFile(apk) as archive:
        require(background_files[""] in archive.namelist(), "Opaque background APK entry missing")
        for identity in C["identities"]:
            icon = identity["icon"]
            fore, fore_files = resources["drawable/" + icon + "_foreground"]
            for density, (_, side) in DENSITIES.items():
                check_png(archive, fore_files[density], side)
            for suffix in ("", "_round"):
                _, files = resources["mipmap/" + icon + suffix]
                adaptive = only(xml_tree(dump_xml(files["anydpi-v26"])), "Adaptive XML missing")
                require(adaptive == ("adaptive-icon", {}, [
                    ("background", {"drawable": background}, []), ("foreground", {"drawable": fore}, []),
                ]), f"Adaptive layer references differ: {icon}{suffix}")
                for density, (side, _) in DENSITIES.items():
                    check_png(archive, files[density], side)
        marker_prefix = b"Lexpo/modules/orionappicon/"
        needed = {marker_prefix + cls for cls in (b"OrionAppIconModule;", b"OrionAppIconPackage;",
                                                 b"OrionLauncherRefreshMarker;")}
        for entry in archive.namelist():
            if re.fullmatch(r"classes(?:[2-9]|[1-9][0-9]+)?\.dex", entry):
                dex = archive.read(entry)
                needed = {marker for marker in needed if marker not in dex}
        require(not needed, "Orion launcher module or lifecycle package missing from DEX")
    return result | {"pngDensities": list(DENSITIES), "adaptiveIconResources": 12,
                     "nativeClassMarkers": True, "privateOneUiRefreshMarker": True}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", type=Path)
    parser.add_argument("android_build_tools", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(verify(args.apk.resolve(), args.android_build_tools.resolve()), indent=2))
    except (OSError, ValueError, KeyError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        parser.exit(1, f"App Icon APK verification failed: {error}\n")
