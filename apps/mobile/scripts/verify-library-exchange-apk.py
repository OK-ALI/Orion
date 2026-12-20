"""Verify the Library Exchange native contract in an already-built Orion APK."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import tempfile
import zipfile

MIME = 'application/vnd.orion.library+json'
AUTHORITY = 'com.okali.orion.orion.library.files'
NATIVE = 'com.okali.orion.libraryexchange.'
MAIN = 'com.okali.orion.MainActivity'
PROVIDER = NATIVE + 'OrionLibraryFileProvider'
MODULE = NATIVE + 'OrionLibraryExchangeModule'
PACKAGE = NATIVE + 'OrionLibraryExchangePackage'


def require(condition, message):
    if not condition:
        raise ValueError(message)


def run(tool, *args):
    return subprocess.run([str(tool), *map(str, args)], capture_output=True,
                          check=True, encoding='utf-8', errors='replace').stdout


def xml_tree(dump):
    roots = []
    stack = []
    for line in dump.splitlines():
        indent = len(line) - len(line.lstrip())
        match = re.match(r'\s*(E|A): (.*)', line)
        if not match:
            continue
        kind, rest = match.groups()
        while stack and stack[-1][0] >= indent:
            stack.pop()
        if kind == 'E':
            child = (rest.split()[0], {}, [])
            (stack[-1][1][2] if stack else roots).append(child)
            stack.append((indent, child))
        elif stack:
            key, value = rest.split('=', 1)
            key = re.sub(r'\(0x[0-9a-f]+\)$', '', key).split(':')[-1]
            quoted = re.match(r'"([^"]*)"', value)
            stack[-1][1][1][key] = quoted[1] if quoted else value.strip()
    return roots


def children(node, name):
    return [entry for entry in node[2] if entry[0] == name]


def only(sequence, message):
    require(len(sequence) == 1, message)
    return sequence[0]


def verify_manifest(manifest, resources, dump_uri_paths):
    root = only(xml_tree(manifest), 'APK manifest root is missing or ambiguous')
    require(root[0] == 'manifest' and root[1].get('package') == 'com.okali.orion', 'Unexpected APK package')
    app = only(children(root, 'application'), 'APK application is missing or ambiguous')
    main = only([node for node in children(app, 'activity') if node[1].get('name') in {MAIN, '.MainActivity'}],
                'Compiled MainActivity missing or ambiguous')
    require(main[1].get('exported') == 'true', 'Compiled MainActivity is not exported')
    provider = only([node for node in children(app, 'provider') if node[1].get('name') == PROVIDER
                     or AUTHORITY in node[1].get('authorities', '').split(';')],
                    'Library Exchange FileProvider missing or ambiguous')
    require(all(provider[1].get(k) == v for k, v in {'name': PROVIDER, 'authorities': AUTHORITY,
            'exported': 'false', 'grantUriPermissions': 'true'}.items()),
            'Library Exchange FileProvider has incorrect access flags or authority')
    meta = only([node for node in children(provider, 'meta-data')
                 if node[1].get('name') == 'android.support.FILE_PROVIDER_PATHS'],
                'Provider paths metadata missing or ambiguous')
    resource = re.search(r'^\s*resource (0x[0-9a-f]+) xml/orion_library_share_paths[^\n]*\n'
                         r'\s*\(\) \(file\) (\S+) type=XML', resources, re.M)
    require(resource and meta[1].get('resource') == '@' + resource[1],
            'FileProvider does not reference the expected packaged path resource')
    path_root = only(xml_tree(dump_uri_paths(resource[2])), 'Provider path resource missing or ambiguous')
    require(path_root[0] == 'paths' and path_root[2] ==
            [('cache-path', {'name': 'orion_library_share', 'path': 'orion-library-share/'}, [])],
            'FileProvider path is missing or broader than the private share cache')

    filters = [node for node in children(main, 'intent-filter')
               if any(child[1].get('mimeType') == MIME for child in children(node, 'data'))]
    actions = ['android.intent.action.SEND', 'android.intent.action.VIEW']
    require(len(filters) == len(actions), 'Missing or duplicated Orion Library VIEW/SEND filters')
    for action in actions:
        expected = [
            ('action', {'name': action}, []),
            ('category', {'name': 'android.intent.category.DEFAULT'}, []),
            ('data', {'mimeType': MIME}, []),
        ]
        require(sum(not attrs and sorted(nodes, key=str) == sorted(expected, key=str)
                    for _, attrs, nodes in filters) == 1,
                'Missing, duplicated or broadened Orion Library filter for ' + action)
    return {'provider': PROVIDER, 'authority': AUTHORITY, 'providerResource': resource[2],
            'mime': MIME, 'actions': actions}


def descriptor(name):
    return 'L' + name.replace('.', '/') + ';'


def dex_methods(output):
    classes = {}
    current = None
    method = None
    for line in output:
        class_record = re.search(r"Class descriptor\s+: '([^']+)'", line)
        if class_record:
            current = classes.setdefault(class_record[1], {})
            method = None
        elif current is not None:
            method_record = re.search(r'\|\[[0-9a-f]+\] (.+?):', line)
            if method_record:
                method = current.setdefault(method_record[1].rsplit('.', 1)[-1], [])
            instruction = re.search(r'\|[0-9a-f]+: (.*)', line)
            if instruction and method is not None:
                method.append(instruction[1].split(' //')[0])
    return classes


def verify_dex(classes):
    owners = (MAIN.replace('MainActivity', 'MainApplication'), PACKAGE, MODULE, PROVIDER)
    for name in owners:
        require(descriptor(name) in classes, 'Missing compiled class ' + name)

    registered = False
    for method in classes[descriptor(owners[0])].values():
        for i in range(len(method) - 2):
            instance = re.fullmatch(r'new-instance (v\d+), ' + re.escape(descriptor(PACKAGE)), method[i])
            if not instance:
                continue
            register = instance[1]
            init = 'invoke-direct {' + register + '}, ' + descriptor(PACKAGE) + '.<init>:()V'
            add = re.fullmatch(r'invoke-(?:virtual|interface) \{v\d+, ' + register +
                               r'\}, Ljava/util/(?:ArrayList|List);\.add:\(Ljava/lang/Object;\)Z', method[i + 2])
            if method[i + 1] == init and add and any('PackageList;.getPackages:' in item for item in method[:i]):
                registered = True
    require(registered, 'MainApplication does not construct and register the compiled Library Exchange package')
    create = classes[descriptor(PACKAGE)].get('createNativeModules', [])
    require(any('new-instance ' in i and descriptor(MODULE) in i for i in create),
            'Library Exchange package does not construct its native module')
    name = classes[descriptor(MODULE)].get('getName', [])
    require(any(re.search(r'const-string(?:/jumbo)? v\d+, "OrionLibraryExchange"$', i) for i in name),
            'Native module does not export the expected bridge name')
    return {'classes': list(owners), 'registeredInMainApplication': True, 'createsNativeModule': True}


def verify(apk, tools):
    def tool(name):
        return tools / (name + ('.exe' if (tools / (name + '.exe')).is_file() else ''))
    manifest = run(tool('aapt2'), 'dump', 'xmltree', apk, '--file', 'AndroidManifest.xml')
    resources = run(tool('aapt2'), 'dump', 'resources', apk)
    result = verify_manifest(manifest, resources, lambda path:
                             run(tool('aapt2'), 'dump', 'xmltree', apk, '--file', path))
    with zipfile.ZipFile(apk) as z, tempfile.TemporaryDirectory(prefix='orion-apk-check-') as temp:
        names = z.namelist()
        require(len(set(names)) == len(names), 'Duplicate ZIP entries in APK')
        require(z.testzip() is None, 'APK ZIP CRC check failed')
        bundle = z.read('assets/index.android.bundle')
        require(bundle.startswith(bytes.fromhex('c61fbc03c103191f')), 'APK embedded bundle is not Hermes')
        require(all(any(marker.encode(codec) in bundle for codec in ('utf8', 'utf-16-le'))
                    for marker in ('OrionLibraryExchange', 'OrionLibraryIncoming', MIME)),
                'Hermes bundle is missing Library Exchange integration')
        require(result['providerResource'] in names, 'Provider path resource is not in APK ZIP')
        classes = {}
        for name in names:
            if not re.fullmatch(r'classes(?:[2-9]|[1-9][0-9]+)?\.dex', name):
                continue
            dex = z.read(name)
            if not any(marker.encode() in dex for marker in
                       (descriptor(PACKAGE), descriptor(MODULE), descriptor(PROVIDER))):
                continue
            dexfile = Path(temp) / name
            dexfile.write_bytes(dex)
            with tempfile.TemporaryFile() as errors, subprocess.Popen(
                    [tool('dexdump'), '-d', dexfile], stdout=subprocess.PIPE, stderr=errors,
                    encoding='utf8', errors='replace') as cmd:
                # Retain only the classes needed to prove integration.
                def tracked_lines():
                    wanted = {descriptor(k) for k in
                              (MAIN.replace('MainActivity', 'MainApplication'), PACKAGE, MODULE, PROVIDER)}
                    relevant = False
                    for line in cmd.stdout:
                        record = re.search(r"Class descriptor\s+: '([^']+)'", line)
                        if record:
                            relevant = record[1] in wanted
                        if relevant:
                            yield line
                parsed = dex_methods(tracked_lines())
                errors.seek(0)
                require(cmd.wait() == 0, 'DEX disassembly failed: ' + errors.read().decode(errors='replace'))
            require(not classes.keys() & parsed.keys(), 'Duplicate Library Exchange classes in APK')
            classes.update(parsed)
        result.update(verify_dex(classes))
    return result | {'hermesIntegration': True, 'zipIntegrity': True}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('apk', type=Path)
    parser.add_argument('android_build_tools', type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(verify(args.apk.resolve(), args.android_build_tools.resolve()), indent=2))
    except (OSError, ValueError, KeyError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        parser.exit(1, f'Library Exchange APK verification failed: {error}\n')
