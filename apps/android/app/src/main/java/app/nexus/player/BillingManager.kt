package app.nexus.player

import android.app.Activity
import android.content.Context
import android.os.Handler
import android.os.Looper
import com.android.billingclient.api.AcknowledgePurchaseParams
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.PurchasesUpdatedListener
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.QueryPurchasesParams

/** First launch and the last known purchase, in plain SharedPreferences (the trial server in TrialSync survives reinstalls; see docs/store/billing.md). */
object LicenseStore {
    private const val PREFS = "nexus_license"
    private const val FIRST_LAUNCH = "first_launch_ms"
    private const val PURCHASED = "purchased"

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** The first launch time, stored on the very first call. */
    fun firstLaunch(context: Context, now: Long = System.currentTimeMillis()): Long {
        val p = prefs(context)
        val stored = p.getLong(FIRST_LAUNCH, 0L)
        val first = LicenseLogic.firstLaunch(stored, now)
        if (stored <= 0L) p.edit().putLong(FIRST_LAUNCH, first).apply()
        return first
    }

    /** Replaces the stored first launch (used after the trial server answered with an earlier time). */
    fun setFirstLaunch(context: Context, value: Long) { prefs(context).edit().putLong(FIRST_LAUNCH, value).apply() }

    /** Last purchase verdict from Play, so a purchased app opens unlocked offline before Play answers. */
    fun purchased(context: Context): Boolean = prefs(context).getBoolean(PURCHASED, false)

    fun setPurchased(context: Context, value: Boolean) { prefs(context).edit().putBoolean(PURCHASED, value).apply() }
}

/**
 * Google Play Billing for the one-time product `nexus_lifetime` (production channel only).
 * Every Play call is wrapped: without Play Billing (sideloaded APK, no Play Store, product not on this
 * track) the status becomes UNAVAILABLE and nothing crashes. `onChange` runs on the main thread.
 */
class BillingManager(context: Context, private val onChange: () -> Unit) : PurchasesUpdatedListener {
    private val app = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private var client: BillingClient? = null
    private var details: ProductDetails? = null

    @Volatile
    var snapshot = BillingSnapshot(purchased = LicenseStore.purchased(app))
        private set

    private fun update(next: BillingSnapshot) {
        main.post {
            if (next.purchased != snapshot.purchased) LicenseStore.setPurchased(app, next.purchased)
            snapshot = next
            onChange()
        }
    }

    /** Connects (or reconnects), then loads the product and the owned purchases (restore). */
    fun start() {
        val c = client ?: runCatching {
            BillingClient.newBuilder(app)
                .setListener(this)
                .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
                .build()
        }.getOrNull()?.also { client = it }
        if (c == null) { update(snapshot.copy(status = BillingStatus.UNAVAILABLE)); return }
        if (c.isReady) { refresh(); return }
        update(snapshot.copy(status = BillingStatus.CONNECTING))
        runCatching {
            c.startConnection(object : BillingClientStateListener {
                override fun onBillingSetupFinished(result: BillingResult) {
                    val status = LicenseLogic.statusForSetup(result.responseCode)
                    if (status == BillingStatus.CONNECTING) refresh() else update(snapshot.copy(status = status))
                }

                // Reconnected on the next start() / restore().
                override fun onBillingServiceDisconnected() { update(snapshot.copy(status = BillingStatus.ERROR)) }
            })
        }.onFailure { update(snapshot.copy(status = BillingStatus.UNAVAILABLE)) }
    }

    /** "Restaurar compra" and every resume: asks Play again for the product and the owned purchases. */
    fun restore() = start()

    private fun refresh() {
        val c = client?.takeIf { it.isReady } ?: return start()
        runCatching {
            val product = QueryProductDetailsParams.Product.newBuilder()
                .setProductId(LicenseLogic.PRODUCT_ID).setProductType(BillingClient.ProductType.INAPP).build()
            c.queryProductDetailsAsync(QueryProductDetailsParams.newBuilder().setProductList(listOf(product)).build()) { result, queried ->
                val found = queried.productDetailsList.firstOrNull { it.productId == LicenseLogic.PRODUCT_ID }
                main.post { details = found }
                val status = LicenseLogic.statusForProducts(result.responseCode, found != null)
                update(snapshot.copy(status = status, price = found?.oneTimePurchaseOfferDetails?.formattedPrice ?: snapshot.price))
            }
            c.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.INAPP).build()) { result, purchases ->
                // Only a successful answer is authoritative (it also clears a refunded purchase).
                if (result.responseCode == BillingClient.BillingResponseCode.OK) handle(purchases, authoritative = true)
            }
        }.onFailure { update(snapshot.copy(status = BillingStatus.ERROR)) }
    }

    /** Opens Play's purchase sheet. False when the product is not loaded (billing unavailable or still connecting). */
    fun buy(activity: Activity): Boolean {
        val c = client?.takeIf { it.isReady }
        val d = details
        if (c == null || d == null) { start(); return false }
        activity.runOnUiThread {
            runCatching {
                val params = BillingFlowParams.newBuilder()
                    .setProductDetailsParamsList(listOf(BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(d).build()))
                    .build()
                c.launchBillingFlow(activity, params)
            }.onFailure { update(snapshot.copy(status = BillingStatus.ERROR)) }
        }
        return true
    }

    override fun onPurchasesUpdated(result: BillingResult, purchases: MutableList<Purchase>?) {
        when (result.responseCode) {
            BillingClient.BillingResponseCode.OK -> handle(purchases.orEmpty(), authoritative = false)
            BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED -> refresh()
            else -> update(snapshot) // cancelled or failed: the page leaves its "waiting" state
        }
    }

    private fun handle(purchases: List<Purchase>, authoritative: Boolean) {
        val records = purchases.map { PurchaseRecord(it.products, it.purchaseState, it.isAcknowledged) }
        purchases.zip(records).filter { LicenseLogic.needsAcknowledge(it.second) }.forEach { acknowledge(it.first) }
        val purchased = LicenseLogic.isPurchased(records) || (!authoritative && snapshot.purchased)
        update(snapshot.copy(purchased = purchased, pending = !purchased && LicenseLogic.isPending(records)))
    }

    /** Unacknowledged purchases are refunded by Play after 3 days; a failed acknowledge is retried on the next refresh. */
    private fun acknowledge(purchase: Purchase) {
        val c = client ?: return
        runCatching {
            c.acknowledgePurchase(AcknowledgePurchaseParams.newBuilder().setPurchaseToken(purchase.purchaseToken).build()) { }
        }
    }

    fun end() {
        runCatching { client?.endConnection() }
        client = null
    }
}
