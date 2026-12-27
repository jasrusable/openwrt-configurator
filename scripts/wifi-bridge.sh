# Sourced on the device by proxy-arp-test.sh and wifi-ports-test.sh: an access
# point's bridge, its ports there already. Two Wi-Fi interfaces and a cable,
# each untagged on VLAN 20, as an SSID's port is.
nx() { ip netns exec "$@"; }
# <port> <namespace> <last byte of its MAC>: the port, and a device behind it.
make_device() {
	ip netns add "$2"
	ip link add "$1" type veth peer name eth0 netns "$2" address "02:00:00:00:00:0$3"
	nx "$2" ip link set eth0 up
}
make_bridge() {
	ip link add br-test type bridge vlan_filtering 1 vlan_default_pvid 0
	ip link add link br-test name br-test.20 type vlan id 20
	for port in lan9 phy0-ap0 phy1-ap0; do
		ip link set "$port" master br-test up
		bridge vlan add dev "$port" vid 20 pvid untagged
	done
	bridge vlan add dev br-test vid 20 self
	ip link set br-test up; ip link set br-test.20 up
}
