package app.nexus.player.render

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.BaseAdapter
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.ProgressBar
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.media3.ui.DefaultTimeBar
import androidx.media3.ui.PlayerView
import androidx.test.platform.app.InstrumentationRegistry
import app.nexus.player.GuideProgramme
import app.nexus.player.InfoBar
import app.nexus.player.InfoBarText
import app.nexus.player.PlayItem
import app.nexus.player.PlayVariant
import app.nexus.player.R
import app.nexus.player.SubtitleResult
import app.nexus.player.guideAt
import app.nexus.player.infoBarFor
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.time.Duration

/**
 * Module 8 layout renders (CI only, `-PnexusRenders`; not part of the normal unit tests and not in the APK).
 *
 * Inflates the REAL player layouts (activity_player, nexus_player_controls inside a real Media3 PlayerView,
 * nx_info_bar, item_nx_channel / item_nx_guide, the "Quality" panel and button (channel versions), the subtitles panel with online results
 * (OpenSubtitles.com) and the app's CC button, the Media3 settings rows the app overrides, nx_preview) with the
 * app's theme and resources under Robolectric's native graphics, fills them with sample data the way
 * PlayerActivity binds them (the info bar through the real infoBarFor / guideAt logic), and saves PNGs at TV
 * (1920×1080, xhdpi, television) and phone-landscape (420dpi) sizes. There is no ExoPlayer and no video: a dark
 * gradient stands in for the picture. These are layout renders, not device captures.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34])
class PlayerLayoutRenderTest {

    /** The player's own Activity theme and layout, without the playback code. */
    class RenderActivity : AppCompatActivity() {
        override fun onCreate(savedInstanceState: Bundle?) {
            setTheme(R.style.Theme_Nexus_Player)
            super.onCreate(savedInstanceState)
            setContentView(R.layout.activity_player)
            // Stand-in for the video: Media3's shutter and surface are hidden, a dark cinematic gradient shows instead.
            val pv = findViewById<PlayerView>(R.id.player_view)
            pv.findViewById<View>(androidx.media3.ui.R.id.exo_shutter)?.setBackgroundColor(Color.TRANSPARENT)
            pv.findViewById<View>(androidx.media3.ui.R.id.exo_content_frame)?.visibility = View.INVISIBLE
            (pv.parent as View).background = backdrop()
        }
    }

    private val outDir = File(System.getProperty("nexus.renders.dir") ?: "build/outputs/player-renders").apply { mkdirs() }
    private val min = 60_000L
    private val now = System.currentTimeMillis()
    private val fmt = InfoBarText { t -> java.text.SimpleDateFormat("HH:mm", java.util.Locale.ROOT).format(java.util.Date(t)) }

    private fun programmes(base: Long, vararg titles: String): List<GuideProgramme> {
        var t = base
        return titles.mapIndexed { i, title -> val len = if (i == 0) 95 * min else 45 * min; GuideProgramme(title, t, t + len).also { t += len } }
    }
    private val channels: List<PlayItem> by lazy {
        val names = listOf("PT: Mock Lumen News 1 HD", "PT: Mock Aurora Generalistas 1", "PT: Mock Meridian Desporto 1", "PT: Mock Atlas Kids 1",
            "PT: Mock Vertex Movies 1 HD", "PT: Mock Harbor Documentaries 1", "PT: Mock Cobalt Music 1", "PT: Mock Nova News 2", "PT: Mock Summit Desporto 2")
        names.mapIndexed { i, n ->
            val p = if (i == 6) emptyList() else programmes(now - (20 + i * 7) * min, "[Mock] Jornal da Noite", "[Mock] Grande Reportagem", "[Mock] Última Edição", "[Mock] Madrugada")
            PlayItem("c$i", n, "http://mock/$i.ts", 100 + i, null, p)
        }
    }
    private val current = 0
    /** Versions of the playing channel, as the web app labels them (PlayerActivity's "Quality" panel). */
    private val variants = listOf(
        PlayVariant("v0", "PT: Mock Lumen News 1 FHD", "http://mock/v0.ts", "FHD"),
        PlayVariant("v1", "PT: Mock Lumen News 1 FHD²", "http://mock/v1.ts", "FHD²"),
        PlayVariant("v2", "PT: Mock Lumen News 1 HD", "http://mock/v2.ts", "HD"),
        PlayVariant("v3", "PT: Mock Lumen News 1 SD", "http://mock/v3.ts", "SD"),
    )

    /** Online subtitles as the player ranks them (PlayerActivity's subtitles panel, search page). Mock data. */
    private val subtitleResults = listOf(
        SubtitleResult(1003L, "pt-br", "Mock.Aurora.Drama.1990.1080p.BluRay", 5_400L, hearingImpaired = false, machineTranslated = false),
        SubtitleResult(1002L, "pt-br", "Mock.Aurora.Drama.1990.720p.WEB", 5_400L, hearingImpaired = true, machineTranslated = false),
        SubtitleResult(1004L, "pt-br", "Mock.Aurora.Drama.1990.AI", 900_000L, hearingImpaired = false, machineTranslated = true),
        SubtitleResult(1005L, "pt-pt", "Mock.Aurora.Drama.1990.PT", 70L, hearingImpaired = false, machineTranslated = false),
        SubtitleResult(1001L, "en", "Mock.Aurora.Drama.1990.1080p.BluRay.x264", 120_345L, hearingImpaired = false, machineTranslated = false),
    )

    // ---------------- scenarios ----------------

    @Test @Config(qualifiers = TV) fun tv_live_controls() = render("tv-live-controls") { liveControls(false); focus(androidx.media3.ui.R.id.exo_play_pause) }
    @Test @Config(qualifiers = TV) fun tv_live_controls_bottom_focus() = render("tv-live-controls-focus-tools") { liveControls(false); focus(androidx.media3.ui.R.id.exo_settings) }
    @Test @Config(qualifiers = TV) fun tv_info_overlay() = render("tv-live-infobar") { infoOverlay() }
    @Test @Config(qualifiers = TV) fun tv_vod_controls() = render("tv-vod-controls") { vodControls(false); focus(androidx.media3.ui.R.id.exo_progress) }
    @Test @Config(qualifiers = TV) fun tv_channel_list() = render("tv-channel-list") { channelPanel(3) }
    @Test @Config(qualifiers = TV) fun tv_guide() = render("tv-guide") { guidePanel(1) }
    @Test @Config(qualifiers = TV) fun tv_settings_sheet() = render("tv-settings-sheet") { vodControls(false); settingsSheet(sub = false) }
    @Test @Config(qualifiers = TV) fun tv_track_sheet() = render("tv-track-sheet") { vodControls(false); settingsSheet(sub = true) }
    @Test @Config(qualifiers = TV) fun tv_error() = render("tv-error") { error() }
    @Test @Config(qualifiers = TV) fun tv_loading_and_chip() = render("tv-loading") { loading() }
    @Test @Config(qualifiers = TV) fun tv_zap_number() = render("tv-zap-number") { zapAndNumber() }
    @Test @Config(qualifiers = TV) fun tv_up_next() = render("tv-up-next") { vodControls(false); find<PlayerView>(R.id.player_view).hideController(); upNext() }
    @Test @Config(qualifiers = TV) fun tv_preview() = renderPreview("tv-live-preview", 1040, 585)
    @Test @Config(qualifiers = TV) fun tv_live_controls_quality() = render("tv-live-controls-quality") { liveControls(false, quality = "FHD"); focus(R.id.nx_variants) }
    @Test @Config(qualifiers = TV) fun tv_quality_list() = render("tv-quality-list") { qualityPanel(playing = 0, focusRow = 2) }
    @Test @Config(qualifiers = TV) fun tv_error_other_quality() = render("tv-error-other-quality") { error(otherQuality = true) }
    @Test @Config(qualifiers = TV) fun tv_opening_variant() = render("tv-opening-variant") { loading(openingVariant = "FHD") }
    @Test @Config(qualifiers = TV) fun tv_vod_controls_online_cc() = render("tv-vod-controls-online-cc") { vodControls(false, onlineCc = true); focus(R.id.nx_subtitles) }
    @Test @Config(qualifiers = TV) fun tv_online_subtitles() = render("tv-online-subtitles") { subtitlesPanel(focusRow = 1) }

    @Test @Config(qualifiers = PHONE) fun phone_live_controls() = render("phone-live-controls") { liveControls(true) }
    @Test @Config(qualifiers = PHONE) fun phone_vod_controls() = render("phone-vod-controls") { vodControls(true) }
    @Test @Config(qualifiers = PHONE) fun phone_channel_list() = render("phone-channel-list") { channelPanel(2) }
    @Test @Config(qualifiers = PHONE) fun phone_error() = render("phone-error") { error() }
    @Test @Config(qualifiers = PHONE) fun phone_preview() = renderPreview("phone-live-preview", 1000, 562)
    @Test @Config(qualifiers = PHONE) fun phone_live_controls_quality() = render("phone-live-controls-quality") { liveControls(true, quality = "FHD") }
    @Test @Config(qualifiers = PHONE) fun phone_quality_list() = render("phone-quality-list") { qualityPanel(playing = 0, focusRow = 1) }
    @Test @Config(qualifiers = PHONE) fun phone_vod_controls_online_cc() = render("phone-vod-controls-online-cc") { vodControls(true, onlineCc = true) }
    @Test @Config(qualifiers = PHONE) fun phone_online_subtitles() = render("phone-online-subtitles") { subtitlesPanel(focusRow = 0) }

    // ---------------- binding (mirrors PlayerActivity) ----------------

    private fun RenderActivity.liveControls(phone: Boolean, quality: String? = null) {
        val pv = find<PlayerView>(R.id.player_view)
        if (phone) compactControlsForPhone(pv)
        configureControls(pv, live = true, zappable = true, seekable = false)
        // PlayerActivity.updateVariantsButton: "Qualidade · FHD" for a channel with several versions.
        quality?.let { pv.findViewById<Button>(R.id.nx_variants).apply { text = getString(R.string.player_variant_button, it); visibility = View.VISIBLE } }
        bindInfoBar(pv.findViewById(R.id.nx_info_ctrl), bar(current))
        showLogo(pv.findViewById(R.id.nx_info_ctrl), channels[current].title)
        pv.findViewById<TextView>(R.id.nx_list_name).text = getString(R.string.player_channel_count, "Portugal", 240)
        showControls(pv)
    }

    private fun RenderActivity.vodControls(phone: Boolean, onlineCc: Boolean = false) {
        val pv = find<PlayerView>(R.id.player_view)
        if (phone) compactControlsForPhone(pv)
        configureControls(pv, live = false, zappable = false, seekable = true)
        pv.findViewById<TextView>(R.id.nx_title).text = "Mock Aurora Drama 1"
        pv.findViewById<TextView>(R.id.nx_subtitle).text = if (onlineCc) "Legendado" else "1990 · Drama"
        // PlayerActivity.onTracksChanged / updateSubtitlesButton: with online subtitles the app's CC replaces Media3's.
        if (onlineCc) { pv.setShowSubtitleButton(false); pv.findViewById<View>(R.id.nx_subtitles).visibility = View.VISIBLE }
        showControls(pv)
        // After show(): what PlayerControlView would show for a 1:39:00 film at 39:36 with a minute buffered.
        pv.findViewById<DefaultTimeBar>(androidx.media3.ui.R.id.exo_progress).apply { setDuration(5_940_000); setPosition(2_376_000); setBufferedPosition(2_460_000) }
        pv.findViewById<TextView>(androidx.media3.ui.R.id.exo_position).text = "39:36"
        pv.findViewById<TextView>(androidx.media3.ui.R.id.exo_duration).text = "1:39:00"
    }

    private fun RenderActivity.infoOverlay() {
        find<PlayerView>(R.id.player_view).hideController()
        val overlay = find<View>(R.id.nx_info_overlay)
        bindInfoBar(overlay, bar(current))
        showLogo(overlay, channels[current].title)
        overlay.visibility = View.VISIBLE
    }

    private fun RenderActivity.channelPanel(focusRow: Int) {
        find<PlayerView>(R.id.player_view).hideController()
        find<TextView>(R.id.channel_list_name).text = getString(R.string.player_channel_count, "Portugal", 240)
        val list = find<ListView>(R.id.channel_list)
        list.adapter = rows(R.layout.item_nx_channel) { row, i ->
            val item = channels[i]
            val playing = i == current
            row.findViewById<TextView>(R.id.nx_row_number).text = item.number?.toString().orEmpty()
            row.findViewById<TextView>(R.id.nx_row_name).apply { text = item.title; setTextColor(getColor(if (playing) R.color.champagne else R.color.ivory)) }
            row.findViewById<View>(R.id.nx_row_playing).visibility = if (playing) View.VISIBLE else View.GONE
            val on = guideAt(item.programmes, now).now
            row.findViewById<TextView>(R.id.nx_row_now).apply { text = on?.title.orEmpty(); visibility = if (on == null) View.GONE else View.VISIBLE }
        }
        find<View>(R.id.channel_scrim).visibility = View.VISIBLE
        list.setItemChecked(current, true)
        list.requestFocus()
        // As PlayerActivity.focusPanelRow on opening: the row sits below the top with its neighbours above it.
        list.setSelectionFromTop(focusRow, (focusRow * 72 * resources.displayMetrics.density).toInt())
    }

    /** PlayerActivity.showQualityPanel + QualityAdapter: the versions of the playing channel. */
    private fun RenderActivity.qualityPanel(playing: Int, focusRow: Int) {
        find<PlayerView>(R.id.player_view).hideController()
        find<TextView>(R.id.quality_list_name).text = variants[playing].title
        val list = find<ListView>(R.id.quality_list)
        list.adapter = object : BaseAdapter() {
            override fun getCount() = variants.size
            override fun getItem(position: Int) = variants[position]
            override fun getItemId(position: Int) = position.toLong()
            override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
                val row = convertView ?: android.view.LayoutInflater.from(parent.context).inflate(R.layout.item_nx_channel, parent, false)
                val v = variants[position]
                val isPlaying = position == playing
                row.findViewById<TextView>(R.id.nx_row_number).visibility = View.GONE
                row.findViewById<TextView>(R.id.nx_row_name).apply { text = v.label; setTextColor(getColor(if (isPlaying) R.color.champagne else R.color.ivory)) }
                row.findViewById<TextView>(R.id.nx_row_now).apply { text = v.title; visibility = View.VISIBLE }
                row.findViewById<View>(R.id.nx_row_playing).visibility = if (isPlaying) View.VISIBLE else View.GONE
                return row
            }
        }
        find<View>(R.id.quality_scrim).visibility = View.VISIBLE
        list.setItemChecked(playing, true)
        list.requestFocus()
        list.setSelectionFromTop(focusRow, (focusRow * 72 * resources.displayMetrics.density).toInt())
    }

    /** PlayerActivity.searchSubtitles + SubtitlesAdapter: the search page of the subtitles panel, with ranked results. */
    private fun RenderActivity.subtitlesPanel(focusRow: Int) {
        find<PlayerView>(R.id.player_view).hideController()
        find<TextView>(R.id.subtitles_title).setText(R.string.player_subs_online_title)
        find<TextView>(R.id.subtitles_list_name).setText(R.string.player_subs_attribution)
        fun language(code: String) = when (code) {
            "pt-br" -> getString(R.string.player_subs_lang_pt_br)
            "pt-pt" -> getString(R.string.player_subs_lang_pt_pt)
            "en" -> getString(R.string.player_subs_lang_en)
            else -> getString(R.string.player_subs_lang_es)
        }
        val list = find<ListView>(R.id.subtitles_list)
        list.adapter = object : BaseAdapter() {
            override fun getCount() = subtitleResults.size
            override fun getItem(position: Int) = subtitleResults[position]
            override fun getItemId(position: Int) = position.toLong()
            override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
                val row = convertView ?: android.view.LayoutInflater.from(parent.context).inflate(R.layout.item_nx_channel, parent, false)
                val r = subtitleResults[position]
                row.findViewById<TextView>(R.id.nx_row_number).visibility = View.GONE
                row.findViewById<TextView>(R.id.nx_row_name).apply { text = "${language(r.language)} · ${r.release}"; setTextColor(getColor(R.color.ivory)) }
                val parts = mutableListOf(resources.getQuantityString(R.plurals.player_subs_downloads, r.downloads.toInt(), java.text.NumberFormat.getIntegerInstance(java.util.Locale.forLanguageTag("pt-PT")).format(r.downloads)))
                if (r.hearingImpaired) parts += getString(R.string.player_subs_hearing_impaired)
                if (r.machineTranslated) parts += getString(R.string.player_subs_machine)
                row.findViewById<TextView>(R.id.nx_row_now).apply { text = parts.joinToString(" · "); visibility = View.VISIBLE }
                row.findViewById<View>(R.id.nx_row_playing).visibility = View.GONE
                return row
            }
        }
        find<View>(R.id.subtitles_scrim).visibility = View.VISIBLE
        list.requestFocus()
        list.setSelectionFromTop(focusRow, (focusRow * 72 * resources.displayMetrics.density).toInt())
    }

    private fun RenderActivity.guidePanel(focusRow: Int) {
        find<PlayerView>(R.id.player_view).hideController()
        find<TextView>(R.id.guide_list_name).text = getString(R.string.player_channel_count, "Portugal", 240)
        val list = find<ListView>(R.id.guide_list)
        list.adapter = rows(R.layout.item_nx_guide) { row, i ->
            val item = channels[i]
            val playing = i == current
            val g = guideAt(item.programmes, now)
            row.findViewById<TextView>(R.id.nx_guide_number).text = item.number?.toString().orEmpty()
            row.findViewById<TextView>(R.id.nx_guide_name).apply { text = item.title; setTextColor(getColor(if (playing) R.color.champagne else R.color.ivory)) }
            val nowView = row.findViewById<TextView>(R.id.nx_guide_now)
            val progress = row.findViewById<ProgressBar>(R.id.nx_guide_progress)
            val nextView = row.findViewById<TextView>(R.id.nx_guide_next)
            val laterView = row.findViewById<TextView>(R.id.nx_guide_later)
            if (g.now == null && g.next == null) {
                nowView.text = getString(R.string.player_guide_empty); nowView.setTextColor(getColor(R.color.muted))
                progress.visibility = View.GONE; nextView.visibility = View.GONE; laterView.visibility = View.GONE
                return@rows
            }
            g.now?.let { nowView.text = "${getString(R.string.player_guide_now)} · ${slot(it)}"; progress.progress = (g.progress * 1000).toInt() }
            g.next?.let { nextView.text = "${getString(R.string.player_guide_next)} · ${slot(it)}" }
            val later = if (playing) g.later.take(4) else emptyList()
            laterView.visibility = if (later.isEmpty()) View.GONE else View.VISIBLE
            laterView.text = (listOf(getString(R.string.player_guide_later)) + later.map { slot(it) }).joinToString("\n")
        }
        find<View>(R.id.guide_scrim).visibility = View.VISIBLE
        list.setItemChecked(current, true)
        list.requestFocus()
        list.setSelectionFromTop(focusRow, (focusRow * 120 * resources.displayMetrics.density).toInt())
    }

    /**
     * Media3's settings popup as the app overrides it: the main list (speed, audio) or, after choosing "Audio", the
     * options list with the check, both bottom-end above the controls where Media3 shows its popup. The rows are the
     * app's exo_styled_* layouts; the container mirrors exo_styled_settings_list (RecyclerView is not on the test
     * classpath).
     */
    private fun RenderActivity.settingsSheet(sub: Boolean) {
        val d = resources.displayMetrics.density
        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundResource(R.drawable.bg_nx_card)
            setPadding(0, (8 * d).toInt(), 0, (8 * d).toInt())
        }
        val inflater = layoutInflater
        listOf(Triple(androidx.media3.ui.R.drawable.exo_styled_controls_speed, "Velocidade", "Normal"),
            Triple(androidx.media3.ui.R.drawable.exo_styled_controls_audiotrack, "Áudio", "Português (5.1)")).forEach { (icon, main, detail) ->
            val row = inflater.inflate(R.layout.exo_styled_settings_list_item, panel, false)
            row.findViewById<ImageView>(R.id.exo_icon).setImageResource(icon)
            row.findViewById<TextView>(R.id.exo_main_text).text = main
            row.findViewById<TextView>(R.id.exo_sub_text).text = detail
            panel.addView(row)
        }
        val subList = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundResource(R.drawable.bg_nx_card)
            setPadding(0, (8 * d).toInt(), 0, (8 * d).toInt())
        }
        listOf("Português (5.1)", "English", "Español").forEachIndexed { i, label ->
            val row = inflater.inflate(R.layout.exo_styled_sub_settings_list_item, subList, false)
            row.findViewById<TextView>(R.id.exo_text).text = label
            row.findViewById<View>(R.id.exo_check).visibility = if (i == 0) View.VISIBLE else View.INVISIBLE
            subList.addView(row)
            if (sub && i == 1) row.post { focusView(row) }
        }
        val root = find<FrameLayout>(android.R.id.content)
        root.addView(if (sub) subList else panel, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.END).apply { setMargins(0, 0, (8 * d).toInt(), (80 * d).toInt()) })
        if (!sub) panel.getChildAt(1)?.let { focusView(it) }
    }

    private fun RenderActivity.error(otherQuality: Boolean = false) {
        find<PlayerView>(R.id.player_view).hideController()
        find<TextView>(R.id.message_title).setText(R.string.player_error_provider)
        find<TextView>(R.id.message).setText(R.string.player_err_access_denied)
        find<View>(R.id.next).visibility = View.VISIBLE
        find<View>(R.id.nx_try_variant).visibility = if (otherQuality) View.VISIBLE else View.GONE
        find<View>(R.id.message_panel).visibility = View.VISIBLE
        focusView(find(R.id.retry))
    }

    /** [openingVariant]: the 10-second rule moved on to that version ("A abrir em FHD…", PlayerActivity.onFallbackTimeout). */
    private fun RenderActivity.loading(openingVariant: String? = null) {
        find<PlayerView>(R.id.player_view).hideController()
        find<TextView>(R.id.nx_status_title).apply { text = channels[current].title; visibility = View.VISIBLE }
        if (openingVariant != null) find<TextView>(R.id.nx_status_text).text = getString(R.string.player_opening_variant, openingVariant)
        else find<TextView>(R.id.nx_status_text).setText(R.string.player_loading)
        find<View>(R.id.nx_status).visibility = View.VISIBLE
        focusView(find(R.id.nx_status_back))
        if (openingVariant != null) return
        find<TextView>(R.id.nx_status_chip_text).text = getString(R.string.player_reconnecting, 2, 5)
        find<View>(R.id.nx_status_chip).visibility = View.VISIBLE
    }

    private fun RenderActivity.zapAndNumber() {
        find<PlayerView>(R.id.player_view).hideController()
        val item = channels[2]
        find<TextView>(R.id.nx_zap_number).text = item.number.toString()
        find<TextView>(R.id.nx_zap_name).text = item.title
        find<TextView>(R.id.nx_zap_hint).text = getString(R.string.player_switching)
        find<View>(R.id.nx_zap).visibility = View.VISIBLE
        find<TextView>(R.id.nx_number_digits).text = "10"
        find<View>(R.id.nx_number).visibility = View.VISIBLE
    }

    private fun RenderActivity.upNext() {
        find<TextView>(R.id.nx_up_next_count).text = getString(R.string.player_next_episode_in, 5)
        find<TextView>(R.id.nx_up_next_title).text = "Mock Meridian · T1 · E4 — O Regresso"
        find<View>(R.id.nx_up_next).visibility = View.VISIBLE
        focusView(find(R.id.nx_up_next_play))
    }

    // ---------------- helpers (copies of PlayerActivity's presentation code) ----------------

    private fun bar(index: Int): InfoBar = infoBarFor(true, channels[index], "Canal ${index + 1}", now, fmt)!!

    /** PlayerActivity.bindInfoBar. */
    private fun RenderActivity.bindInfoBar(root: View, bar: InfoBar) {
        fun gone(v: View, hide: Boolean) { v.visibility = if (hide) View.GONE else View.VISIBLE }
        root.findViewById<TextView>(R.id.nx_info_number).apply { text = bar.number.orEmpty(); gone(this, bar.number == null) }
        root.findViewById<TextView>(R.id.nx_info_name).text = bar.name
        gone(root.findViewById(R.id.nx_info_now_row), bar.now == null)
        gone(root.findViewById(R.id.nx_info_progress), bar.now == null)
        bar.now?.let { now ->
            root.findViewById<TextView>(R.id.nx_info_now).text = now.title
            root.findViewById<TextView>(R.id.nx_info_now_time).text = listOfNotNull(
                now.time, bar.minutesLeft?.let { resources.getQuantityString(R.plurals.player_info_left, it, it) },
            ).joinToString(" · ")
            root.findViewById<ProgressBar>(R.id.nx_info_progress).progress = bar.progress
        }
        root.findViewById<TextView>(R.id.nx_info_next).apply {
            text = bar.next?.let { "${getString(R.string.player_guide_next)} · ${it.time}  ${it.title}" }.orEmpty()
            gone(this, bar.next == null)
        }
    }

    /** PlayerActivity.configureControls (visibility part). */
    private fun RenderActivity.configureControls(pv: PlayerView, live: Boolean, zappable: Boolean, seekable: Boolean) {
        fun show(id: Int, visible: Boolean) { pv.findViewById<View>(id)?.visibility = if (visible) View.VISIBLE else View.GONE }
        show(R.id.nx_prev, zappable); show(R.id.nx_next, zappable); show(R.id.nx_channels, zappable); show(R.id.nx_guide, live)
        show(R.id.nx_pip_guide, false); show(R.id.nx_external, true)
        show(androidx.media3.ui.R.id.exo_progress, seekable); show(androidx.media3.ui.R.id.exo_position, seekable)
        show(androidx.media3.ui.R.id.exo_duration, !live); show(R.id.nx_time_separator, !live); show(R.id.nx_live_badge, live)
        show(R.id.nx_title_box, !live); show(R.id.nx_info_ctrl, live)
        phoneSpacer?.visibility = if (live) View.VISIBLE else View.GONE
        pv.setShowRewindButton(seekable); pv.setShowFastForwardButton(seekable); pv.setShowPreviousButton(false); pv.setShowNextButton(false)
    }

    private var phoneSpacer: View? = null

    /** PlayerActivity.compactControlsForPhone. */
    private fun RenderActivity.compactControlsForPhone(pv: PlayerView) {
        val bar = pv.findViewById<LinearLayout>(androidx.media3.ui.R.id.exo_bottom_bar) ?: return
        val info = bar.findViewById<View>(R.id.nx_info_ctrl) ?: return
        val buttons = bar.findViewById<View>(R.id.nx_buttons_row) ?: return
        val dp = resources.displayMetrics.density
        bar.removeView(info); bar.removeView(buttons)
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.BOTTOM }
        row.addView(info, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = (12 * dp).toInt() })
        row.addView(buttons, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        bar.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        bar.setPadding((16 * dp).toInt(), (10 * dp).toInt(), (12 * dp).toInt(), (4 * dp).toInt())
        buttons.findViewById<View>(R.id.nx_list_name)?.visibility = View.GONE
        info.findViewById<ImageView>(R.id.nx_info_logo)?.layoutParams?.let { it.width = (36 * dp).toInt(); it.height = (36 * dp).toInt() }
        info.findViewById<TextView>(R.id.nx_info_number)?.textSize = 20f
        val top = pv.findViewById<LinearLayout>(R.id.nx_top) ?: return
        val group = buttons as ViewGroup
        val tools = (0 until group.childCount).mapNotNull { group.getChildAt(it) as? ImageButton }
        val spacer = View(this)
        top.addView(spacer, LinearLayout.LayoutParams(0, 1, 1f))
        phoneSpacer = spacer
        for (b in tools) {
            group.removeView(b)
            top.addView(b, LinearLayout.LayoutParams(b.layoutParams.width, b.layoutParams.height).apply { marginStart = (8 * dp).toInt() })
        }
    }

    /** Shows the controller as with a playing stream (no Player here: Media3 dims controls it cannot use). */
    private fun showControls(pv: PlayerView) {
        pv.controllerShowTimeoutMs = 0
        pv.showController()
        val ids = listOf(androidx.media3.ui.R.id.exo_play_pause, androidx.media3.ui.R.id.exo_rew, androidx.media3.ui.R.id.exo_ffwd,
            androidx.media3.ui.R.id.exo_subtitle, androidx.media3.ui.R.id.exo_settings, androidx.media3.ui.R.id.exo_progress,
            R.id.nx_prev, R.id.nx_next, R.id.nx_quality, R.id.nx_aspect, R.id.nx_external, R.id.nx_subtitles)
        for (id in ids) pv.findViewById<View>(id)?.let { it.isEnabled = true; it.alpha = 1f }
        pv.findViewById<ImageButton>(androidx.media3.ui.R.id.exo_play_pause)?.setImageResource(androidx.media3.ui.R.drawable.exo_styled_controls_pause)
    }

    private fun RenderActivity.focus(id: Int) { find<PlayerView>(R.id.player_view).findViewById<View>(id)?.let { focusView(it) } }
    private fun focusView(v: View) { v.isFocusable = true; v.isFocusableInTouchMode = true; v.requestFocus() }

    /** A stand-in channel logo (the real one is downloaded by LogoLoader): a wordmark on transparent. */
    private fun RenderActivity.showLogo(root: View, name: String) {
        val word = name.substringAfter("Mock ").substringBefore(' ').uppercase()
        val bmp = Bitmap.createBitmap(160, 160, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        val gold = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(232, 168, 74) }
        c.save(); c.rotate(45f, 80f, 58f); c.drawRoundRect(RectF(56f, 34f, 104f, 82f), 6f, 6f, gold); c.restore()
        val text = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textSize = 26f; typeface = Typeface.DEFAULT_BOLD; textAlign = Paint.Align.CENTER }
        c.drawText(word, 80f, 132f, text)
        root.findViewById<ImageView>(R.id.nx_info_logo).apply { setImageBitmap(bmp); visibility = View.VISIBLE }
    }

    private fun slot(p: GuideProgramme) = "${fmt.time(p.start)}–${fmt.time(p.stop)}  ${p.title}"

    private fun rows(layout: Int, bind: (View, Int) -> Unit) = object : BaseAdapter() {
        override fun getCount() = channels.size
        override fun getItem(position: Int) = channels[position]
        override fun getItemId(position: Int) = position.toLong()
        override fun getView(position: Int, convertView: View?, parent: ViewGroup): View =
            (convertView ?: android.view.LayoutInflater.from(parent.context).inflate(layout, parent, false)).also { bind(it, position) }
    }

    private fun <T : View> AppCompatActivity.find(id: Int): T = findViewById(id)

    // ---------------- rendering ----------------

    private fun render(name: String, setup: RenderActivity.() -> Unit) {
        runCatching { InstrumentationRegistry.getInstrumentation().setInTouchMode(false) }
        val controller = Robolectric.buildActivity(RenderActivity::class.java).setup()
        val activity = controller.get()
        activity.setup()
        save(name, activity.window.decorView)
        controller.pause().stop().destroy()
    }

    /** nx_preview at the size the Live TV page reports, over an Obsidian page. */
    private fun renderPreview(name: String, widthPx: Int, heightPx: Int) = render(name) {
        find<View>(R.id.player_view).visibility = View.INVISIBLE
        val root = find<FrameLayout>(android.R.id.content)
        root.background = GradientDrawable().apply { setColor(getColor(R.color.obsidian)) }
        val box = layoutInflater.inflate(R.layout.nx_preview, root, false) as FrameLayout
        box.findViewById<PlayerView>(R.id.preview_view).apply {
            findViewById<View>(androidx.media3.ui.R.id.exo_shutter)?.setBackgroundColor(Color.TRANSPARENT)
            findViewById<View>(androidx.media3.ui.R.id.exo_content_frame)?.visibility = View.INVISIBLE
        }
        box.background = backdrop()
        val item = channels[current]
        val g = guideAt(item.programmes, now)
        box.findViewById<TextView>(R.id.preview_title).text = item.title
        box.findViewById<TextView>(R.id.preview_programme).text = g.now?.title.orEmpty()
        box.findViewById<ProgressBar>(R.id.preview_progress).progress = (g.progress * 1000).toInt()
        root.addView(box, FrameLayout.LayoutParams(widthPx, heightPx).apply { setMargins(96, 120, 0, 0) })
    }

    private fun save(name: String, root: View) {
        val looper = shadowOf(Looper.getMainLooper())
        looper.idleFor(Duration.ofMillis(600))
        val dm = root.resources.displayMetrics
        if (root.width == 0 || root.height == 0) {
            root.measure(View.MeasureSpec.makeMeasureSpec(dm.widthPixels, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(dm.heightPixels, View.MeasureSpec.EXACTLY))
            root.layout(0, 0, dm.widthPixels, dm.heightPixels)
        }
        looper.idleFor(Duration.ofMillis(400))
        val bmp = Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        canvas.drawColor(Color.BLACK)
        root.draw(canvas)
        File(outDir, "$name.png").outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        println("render $name ${root.width}x${root.height} -> ${File(outDir, "$name.png").absolutePath}")
    }

    companion object {
        /** Android TV: 1920×1080 at xhdpi = 960×540dp (values-w720dp applies), Portuguese (Portugal). */
        const val TV = "pt-rPT-w960dp-h540dp-land-television-xhdpi"
        /** Phone in landscape (the player forces it): 2402×1081 px at 420dpi, like a recent Samsung phone. */
        const val PHONE = "pt-rPT-w915dp-h412dp-land-420dpi"

        fun backdrop() = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(Color.rgb(22, 44, 58), Color.rgb(46, 38, 30), Color.rgb(12, 14, 18)))
    }
}
