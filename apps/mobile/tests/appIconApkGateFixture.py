"""Source-level cases for the future compiled launcher verifier, using a recorded APK as read-only input."""
import copy
from pathlib import Path
import runpy
import sys
import unittest

G = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/verify-app-icon-apk.py"))
APK, AAPT = map(Path, sys.argv[1:])
sys.argv = sys.argv[:1]


def dump_tree(node, depth=0):
    name, props, children = node
    indent = "  " * depth
    lines = [indent + "E: " + name]
    lines.extend(indent + '  A: ' + key + '="' + str(value) + '"' for key, value in props.items())
    for child in children:
        lines.extend(dump_tree(child, depth+1))
    return lines


class AppIconGateFixture(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.manifest = G["run"](AAPT, "dump", "xmltree", APK, "--file", "AndroidManifest.xml")
        cls.root = G["only"](G["xml_tree"](cls.manifest), "manifest")
        cls.resources = G["resource_dump"](G["run"](AAPT, "dump", "resources", APK))

    def setUp(self):
        self.fixture = copy.deepcopy(self.root)
        self.refs = dict(self.resources)
        app = G["children"](self.fixture, "application")[0]
        main = next(node for node in G["children"](app, "activity") if node[1].get("name") == G["C"]["target"])
        self.main_filters = main[2]
        self.original_launcher = next(node for node in main[2] if G["launcher_filter"](node))
        main[2].remove(self.original_launcher)
        self.aliases = []
        for i, identity in enumerate(G["C"]["identities"]):
            ref = f"@0x7fffff{i:02x}"
            self.refs["mipmap/" + identity["icon"]] = (ref, {})
            node = ("activity-alias", {
                "name": "." + identity["suffix"], "targetActivity": G["C"]["target"],
                "exported": "true", "enabled": str(i == 0).lower(),
                "label": self.refs["string/app_name"][0], "icon": ref,
            }, [copy.deepcopy(self.original_launcher)])
            app[2].append(node)
            self.aliases.append(node)

    def verify(self):
        return G["verify_manifest"]("\n".join(dump_tree(self.fixture)), self.refs)

    def test_corrected_archive_has_no_aliases_and_fails_new_gate(self):
        with self.assertRaisesRegex(ValueError, "Unexpected direct launcher"):
            G["verify_manifest"](self.manifest, self.resources)

    def test_complete_six_alias_fixture(self):
        self.assertEqual(self.verify()["defaultAlias"], "classic")

    def test_duplicate_enabled_alias(self):
        self.aliases[1][1]["enabled"] = "true"
        with self.assertRaisesRegex(ValueError, "Alias attributes differ"):
            self.verify()

    def test_wrong_target(self):
        self.aliases[5][1]["targetActivity"] = ".DifferentActivity"
        with self.assertRaisesRegex(ValueError, "Alias attributes differ"):
            self.verify()

    def test_intent_filter_on_alias(self):
        self.aliases[0][2].append(copy.deepcopy(self.main_filters[-1]))
        with self.assertRaisesRegex(ValueError, "Alias routes differ"):
            self.verify()

    def test_duplicate_library_filter_on_real_activity(self):
        self.main_filters.append(copy.deepcopy(self.main_filters[-1]))
        with self.assertRaisesRegex(ValueError, "Library MIME routing changed"):
            self.verify()


if __name__ == "__main__":
    unittest.main(verbosity=2)
