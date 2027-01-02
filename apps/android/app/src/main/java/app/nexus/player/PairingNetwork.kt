package app.nexus.player

/**
 * Picks the address the phone can reach (pure, unit-tested). Only private IPv4 on Wi-Fi / Ethernet-like
 * interfaces: never loopback, link-local, cellular (rmnet, ccmni…) or VPN tunnels (tun, ppp, ipsec).
 */
object PairingNetwork {
    data class Candidate(val iface: String, val address: String, val up: Boolean = true)

    sealed class Pick {
        data class Address(val ip: String) : Pick()
        /** No usable network interface is up (no Wi-Fi / cable). */
        data object NoNetwork : Pick()
        /** Connected, but without a private IPv4 address (IPv6-only or cellular). */
        data object NoIpv4 : Pick()
    }

    private val EXCLUDED = Regex("^(lo|rmnet|ccmni|pdp|v4-rmnet|tun|ppp|ipsec|dummy|p2p).*", RegexOption.IGNORE_CASE)
    private val PREFERRED = Regex("^(wlan|eth|en|wl|ap|swlan).*", RegexOption.IGNORE_CASE)
    private val IPV4 = Regex("^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$")

    fun isPrivateIpv4(a: String): Boolean {
        val m = IPV4.matchEntire(a) ?: return false
        val o = m.groupValues.drop(1).map { it.toInt() }
        if (o.any { it > 255 }) return false
        return o[0] == 10 || (o[0] == 172 && o[1] in 16..31) || (o[0] == 192 && o[1] == 168)
    }

    fun pick(candidates: List<Candidate>): Pick {
        val usable = candidates.filter { it.up && !EXCLUDED.matches(it.iface) }
        if (usable.isEmpty()) return Pick.NoNetwork
        val v4 = usable.filter { isPrivateIpv4(it.address) }
        val best = v4.firstOrNull { PREFERRED.matches(it.iface) } ?: v4.firstOrNull() ?: return Pick.NoIpv4
        return Pick.Address(best.address)
    }
}
