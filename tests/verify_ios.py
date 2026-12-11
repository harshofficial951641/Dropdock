"""Compare the profiles and embedded identifiers of a local development IPA.
This checks the entitlement mismatch seen with xtool 1.24.0. iOS still performs
the actual signature verification. Never upload the developer IPA or profiles.
"""
import plistlib
import re
import sys
import zipfile


def plist(data):
    return plistlib.loads(re.search(rb'<\?xml.*?</plist>', data, re.S).group(0))


with zipfile.ZipFile(sys.argv[1]) as ipa:
    main = 'Payload/Dropdock.app/'
    extension = main + 'PlugIns/Share.appex/'
    groups = []
    for root in [main, extension]:
        info = plistlib.loads(ipa.read(root + 'Info.plist'))
        profile = plist(ipa.read(root + 'embedded.mobileprovision'))
        code = ipa.read(root + info['CFBundleExecutable'])
        entitlement = next(e for e in (plistlib.loads(b) for b in
            re.findall(rb'<\?xml.*?</plist>', code, re.S) if b'application-identifier' in b)
            if 'application-identifier' in e)
        identifier = entitlement['application-identifier']
        assert identifier == profile['Entitlements']['application-identifier']
        assert identifier.split('.', 1)[1] == info['CFBundleIdentifier']
        groups.append(set(entitlement['keychain-access-groups']))
        assert not entitlement.get('com.apple.security.application-groups')
        if root == extension:
            assert info['NSExtension']['NSExtensionPointIdentifier'] == 'com.apple.share-services'
            assert b'DropdockShareController' in code
        print(info['CFBundleExecutable'], 'matches provisioning profile')
    assert groups[0].intersection(groups[1]), 'Missing shared pairing access'
    print('Shared keychain access confirmed')
