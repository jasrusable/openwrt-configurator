# Sourced by the tests that boot one OpenWrt container (bss-load-test.sh,
# proxy-arp-test.sh, wifi-ports-test.sh, mwan3-test.sh), with `root` set: the
# container ($dev), a scratch folder ($work), and what is said of each check.
# Needs docker (privileged containers) and `npm ci` done.
. "$root/scripts/openwrt-image.sh"
echo "OpenWrt $version ($image)"
dev=onc-$(basename "$0" .sh)-$$
work=$(mktemp -d)
networks=''
failures=0

pass() { printf '  ok    %s\n' "$*"; }
fail() { printf '  FAIL  %s\n' "$*"; failures=$((failures + 1)); }
# <what> <expected> <got>
same() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1: expected [$2], got [$3]"; fi; }
# Last: exits 1 on any failure, after the log lines matching $1.
finish() {
  if [ "$failures" = 0 ]; then echo "all passed"; exit 0; fi
  echo "$failures failed"
  on_device "logread | grep -iE '$1' | tail -8" || true
  exit 1
}

cleanup() {
  docker rm -f "$dev" "$dev-peer" >/dev/null 2>&1 || true
  for network in $networks; do docker network rm "$network" >/dev/null 2>&1 || true; done
  rm -rf "$work"
}
trap cleanup EXIT INT TERM

on_device() { docker exec "$dev" sh -c "$1"; }
# Any of these on a second device, where a test has one: on_peer boot_device.
on_peer() { (dev=$dev-peer; "$@"); }
# Up to $2 seconds for a condition on the device.
wait_for() { on_device "n=0; until { $1; } >/dev/null 2>&1; do [ \$n -lt $2 ] || exit 1; sleep 1; n=\$((n+1)); done"; }
service_pid() { on_device "ubus call service list '{\"name\":\"$1\"}' | jsonfilter -e '@.*.instances.*.pid'"; }

boot_device() {
  docker run -d ${platform:+--platform "$platform"} --name "$dev" --privileged "$image" /sbin/init >/dev/null 2>&1
  wait_for 'ubus list' 60
  quiet_kmsg "$dev"
}

# Fetched by a container that is not booted (it has Docker's route out; a
# booted one's LAN takes eth0), and installed offline. The server has cut an
# index short: tried again, and what is still missing is said.
install_packages() { fetch_packages "$@"; add_packages; }
fetch_packages() {
  mkdir -p "$work/apk"
  for try in 1 2 3 4 5; do
    docker run --rm ${platform:+--platform "$platform"} -v "$work/apk:/out" "$image" \
      sh -c 'mkdir -p /var/lock; apk update && apk fetch -R -o /out "$@"' sh "$@" >"$work/fetch.log" 2>&1 && break
    [ "$try" != 5 ] || { echo "could not fetch $*:"; tail -5 "$work/fetch.log"; exit 1; }
    sleep $((try * 5))
  done
}
add_packages() {
  docker cp "$work/apk" "$dev:/root/apk" >/dev/null 2>&1
  on_device 'apk add --allow-untrusted --repositories-file /dev/null /root/apk/*.apk >/tmp/apk.log 2>&1 || { tail -5 /tmp/apk.log; exit 1; }'
}

# A feature's or a patch's files, put where a device has them: $1 is a
# JavaScript expression giving them, `intent` the sample one.
install_files() {
  (cd "$root" && npx ts-node --transpile-only -e '
    const { mkdirSync, writeFileSync } = require("fs");
    const { dirname } = require("path");
    const intent = require("./src/intent/schema").intentSchema.parse(require("./sampleConfigs/intent.json"));
    for (const { path, content, mode } of eval(process.argv[2])) {
      const at = process.argv[1] + path;
      mkdirSync(dirname(at), { recursive: true });
      writeFileSync(at, content, { mode: parseInt(mode ?? "0644", 8) });
    }
  ' "$work/files" "$1")
  docker cp "$work/files" "$dev:/root/files" >/dev/null 2>&1
  on_device 'cp -r /root/files/. /'
}
