#!/bin/sh
# Makes a throwaway CA and a server certificate for the local webhook sink, and lets debug builds trust the CA.
# Private keys stay outside the repository; the CA key is deleted as soon as the server certificate is signed.
#
# usage: make-cert.sh [extra subjectAltName ...]    e.g. make-cert.sh IP:192.168.1.20
set -eu

repo=$(cd "$(dirname "$0")/../.." && pwd)
out=${QUIK_SINK_DIR:-${TMPDIR:-/tmp}/quik-webhook-sink}
res="$repo/androidApp/src/debugLocal/res"
base="$repo/androidApp/src/debug/res/xml/debug_network_security_config.xml"

# 10.0.2.2 is this machine as seen from the Android emulator.
san="IP:10.0.2.2,IP:127.0.0.1,DNS:localhost"
for extra in "$@"; do san="$san,$extra"; done

umask 077
mkdir -p "$out"
cd "$out"

openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
    -keyout ca.key -out ca.pem -days 30 -subj "/CN=Quik development CA" \
    -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign" 2>/dev/null
openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
    -keyout server.key -out server.csr -subj "/CN=Quik webhook sink" 2>/dev/null
printf 'subjectAltName=%s\nbasicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\n' "$san" > server.ext
openssl x509 -req -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial \
    -out server.pem -days 30 -extfile server.ext 2>/dev/null
rm -f ca.key ca.srl server.csr server.ext

# The debug build picks this directory up when it exists (androidApp/build.gradle.kts). It is git-ignored.
mkdir -p "$res/raw" "$res/xml"
cp ca.pem "$res/raw/quik_dev_ca.pem"
chmod 644 "$res/raw/quik_dev_ca.pem"
overrides='    <!-- Written by scripts/webhook-sink/make-cert.sh. Debuggable builds also trust the development CA. -->\
    <debug-overrides>\
        <trust-anchors>\
            <certificates src="@raw/quik_dev_ca" />\
        </trust-anchors>\
    </debug-overrides>'
sed "s|</network-security-config>|$overrides\\
</network-security-config>|" "$base" > "$res/xml/dev_ca_network_security_config.xml"
chmod 644 "$res/xml/dev_ca_network_security_config.xml"

echo "server certificate and key: $out/server.pem, $out/server.key (subjectAltName: $san)"
echo "development CA for debug builds: $res/raw/quik_dev_ca.pem"
echo "rebuild and reinstall the debug build so that it trusts the new CA"
