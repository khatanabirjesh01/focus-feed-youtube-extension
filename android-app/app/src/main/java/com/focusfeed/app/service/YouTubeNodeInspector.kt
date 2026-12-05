package com.focusfeed.app.service

import android.graphics.Rect
import android.view.accessibility.AccessibilityNodeInfo

/**
 * Lightweight, defensive accessibility inspector strictly for com.google.android.youtube.
 */
object YouTubeNodeInspector {

    const val YOUTUBE_PACKAGE = "com.google.android.youtube"

    enum class AdState {
        NONE,
        ACTIVE_COUNTDOWN,
        SKIP_READY
    }

    data class AdInspectionResult(
        val state: AdState,
        val skipNode: AccessibilityNodeInfo? = null
    )

    private val SHORTS_PLAYER_IDS = listOf(
        "$YOUTUBE_PACKAGE:id/reel_recycler",
        "$YOUTUBE_PACKAGE:id/reel_watch_fragment_root",
        "$YOUTUBE_PACKAGE:id/reel_player_page_container",
        "$YOUTUBE_PACKAGE:id/reel_player_underlay",
        "$YOUTUBE_PACKAGE:id/reel_dyn_share",
        "$YOUTUBE_PACKAGE:id/reel_progress_bar",
        "$YOUTUBE_PACKAGE:id/reel_watch_player"
    )

    private val SKIP_AD_IDS = listOf(
        "$YOUTUBE_PACKAGE:id/skip_ad_button",
        "$YOUTUBE_PACKAGE:id/skip_ad_button_text",
        "$YOUTUBE_PACKAGE:id/modern_skip_ad_text",
        "$YOUTUBE_PACKAGE:id/modern_skip_ad_button",
        "$YOUTUBE_PACKAGE:id/skip_ad_button_modern",
        "$YOUTUBE_PACKAGE:id/skip_ad_button_container",
        "$YOUTUBE_PACKAGE:id/skip_ad_text",
        "$YOUTUBE_PACKAGE:id/ad_skip_button"
    )

    private val AD_INDICATOR_IDS = listOf(
        "$YOUTUBE_PACKAGE:id/ad_progress_text",
        "$YOUTUBE_PACKAGE:id/ad_countdown",
        "$YOUTUBE_PACKAGE:id/ad_overlay",
        "$YOUTUBE_PACKAGE:id/player_ad_overlay",
        "$YOUTUBE_PACKAGE:id/ad_cta_button",
        "$YOUTUBE_PACKAGE:id/ad_badge"
    ) + SKIP_AD_IDS

    private val WATCH_PLAYER_IDS = listOf(
        "$YOUTUBE_PACKAGE:id/watch_player",
        "$YOUTUBE_PACKAGE:id/player_fragment_container",
        "$YOUTUBE_PACKAGE:id/player_view",
        "$YOUTUBE_PACKAGE:id/next_gen_watch_container"
    )

    private val TOOLBAR_IDS = listOf(
        "$YOUTUBE_PACKAGE:id/toolbar",
        "$YOUTUBE_PACKAGE:id/action_bar",
        "$YOUTUBE_PACKAGE:id/toolbar_container"
    )

    private val SEARCH_ACTIVE_IDS = listOf(
        "$YOUTUBE_PACKAGE:id/search_edit_text",
        "$YOUTUBE_PACKAGE:id/search_query",
        "$YOUTUBE_PACKAGE:id/search_box"
    )

    private val MODAL_SHEET_IDS = listOf(
        "$YOUTUBE_PACKAGE:id/engagement_panel_wrapper",
        "$YOUTUBE_PACKAGE:id/engagement_panel_content",
        "$YOUTUBE_PACKAGE:id/bottom_sheet_container",
        "$YOUTUBE_PACKAGE:id/design_bottom_sheet"
    )

    private val ENGAGEMENT_PANEL_IDS = listOf(
        "$YOUTUBE_PACKAGE:id/engagement_panel_wrapper",
        "$YOUTUBE_PACKAGE:id/engagement_panel_content"
    )

    private val COMMENTS_COMPOSER_IDS = listOf(
        "$YOUTUBE_PACKAGE:id/comment_composer",
        "$YOUTUBE_PACKAGE:id/comments_composer"
    )

    private val SUGGESTIONS_ANCHOR_IDS = listOf(
        "$YOUTUBE_PACKAGE:id/related_chip_cloud",
        "$YOUTUBE_PACKAGE:id/watch_next_feed"
    )

    private val SKIP_READY_EXACT = setOf("skip", "skip ad", "skip ads")
    private val AD_COUNTDOWN_REGEX = Regex("""^(skip\s+in\s+\d+|you\s+can\s+skip.*|\d+\s*s?)$""", RegexOption.IGNORE_CASE)
    private val AD_ORDINAL_REGEX = Regex("""\bad\s+\d+\s+of\s+\d+\b""", RegexOption.IGNORE_CASE)

    fun isShortsPlayerActive(root: AccessibilityNodeInfo): Boolean {
        return SHORTS_PLAYER_IDS.any { id -> hasVisibleNodeById(root, id) }
    }

    /**
     * Inspects the active YouTube player for an ad and determines whether:
     * - no ad is present (NONE)
     * - an ad or greyed-out skip countdown is still running (ACTIVE_COUNTDOWN)
     * - the Skip button is enabled, visible, and ready to click (SKIP_READY)
     */
    fun inspectAdState(
        root: AccessibilityNodeInfo,
        screenWidthPx: Int,
        screenHeightPx: Int
    ): AdInspectionResult {
        var adDetected = false

        // 1. Check known Skip Ad resource IDs first
        for (id in SKIP_AD_IDS) {
            val nodes = safeFindById(root, id)
            for (node in nodes) {
                if (!safeIsVisible(node)) continue
                adDetected = true
                val label = readNodeLabel(node)
                if (!isSkipCountdownText(label)) {
                    val clickable = findCompactClickableTarget(node, screenWidthPx, screenHeightPx)
                    if (clickable != null) {
                        return AdInspectionResult(AdState.SKIP_READY, clickable)
                    }
                }
            }
        }

        // 2. Check legacy/modern ad indicator IDs
        for (id in AD_INDICATOR_IDS) {
            if (hasVisibleNodeById(root, id)) {
                adDetected = true
                break
            }
        }

        // 3. Scan inside active player bounds (catches Litho nodes that use contentDescription or lack view IDs)
        val playerContainer = findPrimaryPlayerContainer(root, screenWidthPx)
        val fallbackBottom = if (screenWidthPx > screenHeightPx) {
            screenHeightPx // Landscape fullscreen: Skip button sits near bottom-right
        } else {
            (screenHeightPx * 0.58f).toInt()
        }
        val playerRect = playerContainer?.let { safeGetBounds(it) }
            ?: Rect(0, 0, screenWidthPx, fallbackBottom)

        val scanRoot = playerContainer ?: root
        val scanResult = scanSubtreeForAdAndSkip(
            node = scanRoot,
            playerRect = playerRect,
            screenWidthPx = screenWidthPx,
            screenHeightPx = screenHeightPx,
            depth = 0,
            maxDepth = if (playerContainer != null) 14 else 10
        )

        if (scanResult.skipTarget != null) {
            return AdInspectionResult(AdState.SKIP_READY, scanResult.skipTarget)
        }
        if (adDetected || scanResult.adMarkerSeen) {
            return AdInspectionResult(AdState.ACTIVE_COUNTDOWN, null)
        }
        return AdInspectionResult(AdState.NONE, null)
    }

    fun tryClickTarget(target: AccessibilityNodeInfo?): Boolean {
        if (target == null) return false
        return try {
            target.isVisibleToUser &&
                target.isEnabled &&
                target.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        } catch (_: Exception) {
            false
        }
    }

    fun isSkipReadyLabel(rawText: String?): Boolean {
        val clean = (rawText ?: "").trim().lowercase()
        return clean in SKIP_READY_EXACT
    }

    fun isSkipCountdownText(rawText: String?): Boolean {
        val clean = (rawText ?: "").trim().lowercase()
        if (clean.isEmpty()) return false
        if (AD_COUNTDOWN_REGEX.matches(clean)) return true
        if (clean.contains("skip in ") || clean.contains("can skip")) return true
        return false
    }

    fun isAdTextMarker(rawText: String?): Boolean {
        val clean = (rawText ?: "").trim().lowercase()
        if (clean.isEmpty()) return false
        return clean == "sponsored" ||
            clean.startsWith("sponsored ") ||
            clean.startsWith("sponsored·") ||
            clean.startsWith("ad ·") ||
            clean.startsWith("ad:") ||
            AD_ORDINAL_REGEX.containsMatchIn(clean) ||
            clean.contains("video will play after ad") ||
            isSkipCountdownText(clean) ||
            isSkipReadyLabel(clean)
    }

    fun isCompactSkipBounds(
        boundsWidth: Int,
        boundsHeight: Int,
        screenWidthPx: Int,
        screenHeightPx: Int
    ): Boolean {
        if (boundsWidth < 20 || boundsHeight < 20) return false
        val maxW = (screenWidthPx * 0.45f).toInt().coerceAtLeast(100)
        val maxH = (screenHeightPx * 0.22f).toInt().coerceAtLeast(60)
        return boundsWidth <= maxW && boundsHeight <= maxH
    }

    private data class SubtreeAdScan(var adMarkerSeen: Boolean = false, var skipTarget: AccessibilityNodeInfo? = null)

    private fun scanSubtreeForAdAndSkip(
        node: AccessibilityNodeInfo,
        playerRect: Rect,
        screenWidthPx: Int,
        screenHeightPx: Int,
        depth: Int,
        maxDepth: Int
    ): SubtreeAdScan {
        val result = SubtreeAdScan()
        if (depth > maxDepth) return result
        try {
            if (!safeIsVisible(node)) return result
            val bounds = safeGetBounds(node)
            if (bounds != null && !Rect.intersects(bounds, playerRect)) {
                return result
            }

            val txt = node.text?.toString()?.trim() ?: ""
            val desc = node.contentDescription?.toString()?.trim() ?: ""

            if (isSkipReadyLabel(txt) || isSkipReadyLabel(desc)) {
                result.adMarkerSeen = true
                if (!isSkipCountdownText(txt) && !isSkipCountdownText(desc)) {
                    val clickable = findCompactClickableTarget(node, screenWidthPx, screenHeightPx)
                    if (clickable != null) {
                        result.skipTarget = clickable
                        return result
                    }
                }
            } else if (isAdTextMarker(txt) || isAdTextMarker(desc)) {
                result.adMarkerSeen = true
            }

            val count = node.childCount.coerceAtMost(24)
            for (i in 0 until count) {
                val child = node.getChild(i) ?: continue
                val childScan = scanSubtreeForAdAndSkip(
                    child,
                    playerRect,
                    screenWidthPx,
                    screenHeightPx,
                    depth + 1,
                    maxDepth
                )
                if (childScan.adMarkerSeen) result.adMarkerSeen = true
                if (childScan.skipTarget != null) {
                    result.skipTarget = childScan.skipTarget
                    return result
                }
            }
        } catch (_: Exception) {
        }
        return result
    }

    private fun findCompactClickableTarget(
        node: AccessibilityNodeInfo,
        screenWidthPx: Int,
        screenHeightPx: Int
    ): AccessibilityNodeInfo? {
        return try {
            if (!node.isEnabled || !safeIsVisible(node)) return null
            var current: AccessibilityNodeInfo? = node
            var depth = 0
            while (current != null && depth < 7) {
                if (!current.isEnabled) return null
                val b = safeGetBounds(current) ?: return null
                if (!isCompactSkipBounds(b.width(), b.height(), screenWidthPx, screenHeightPx)) {
                    // Reached a container too large to be the Skip pill (e.g. full video player overlay)
                    return null
                }
                val supportsClickAction = current.isClickable ||
                    current.actionList.any { it.id == AccessibilityNodeInfo.ACTION_CLICK }
                if (supportsClickAction && safeIsVisible(current)) {
                    return current
                }
                current = current.parent
                depth++
            }
            null
        } catch (_: Exception) {
            null
        }
    }

    private fun findPrimaryPlayerContainer(root: AccessibilityNodeInfo, screenWidthPx: Int): AccessibilityNodeInfo? {
        val minWidth = (screenWidthPx * 0.55f).toInt()
        for (id in WATCH_PLAYER_IDS) {
            val nodes = safeFindById(root, id)
            for (n in nodes) {
                if (!safeIsVisible(n)) continue
                val r = safeGetBounds(n) ?: continue
                if (r.width() >= minWidth && r.height() >= 120) return n
            }
        }
        return null
    }

    private fun readNodeLabel(node: AccessibilityNodeInfo): String {
        return try {
            val t = node.text?.toString()?.trim()
            if (!t.isNullOrEmpty()) return t
            node.contentDescription?.toString()?.trim() ?: ""
        } catch (_: Exception) {
            ""
        }
    }

    fun isCommentsPanelOpen(root: AccessibilityNodeInfo, screenHeightPx: Int): Boolean {
        for (id in ENGAGEMENT_PANEL_IDS) {
            val panels = safeFindById(root, id)
            for (panel in panels) {
                if (!safeIsVisible(panel)) continue
                val bounds = safeGetBounds(panel) ?: continue
                if (bounds.height() >= (screenHeightPx * 0.18f) && containsCommentsHeader(panel)) {
                    return true
                }
            }
        }
        return COMMENTS_COMPOSER_IDS.any { id -> hasVisibleNodeById(root, id) }
    }

    fun tryCloseOpenCommentsPanel(root: AccessibilityNodeInfo, screenHeightPx: Int): Boolean {
        for (id in ENGAGEMENT_PANEL_IDS) {
            val panels = safeFindById(root, id)
            for (panel in panels) {
                if (!safeIsVisible(panel)) continue
                val bounds = safeGetBounds(panel) ?: continue
                if (bounds.height() >= (screenHeightPx * 0.18f) && containsCommentsHeader(panel)) {
                    val closeBtn = findCloseButtonInSubtree(panel)
                    if (closeBtn != null && clickUpTree(closeBtn, 3)) return true
                }
            }
        }

        val closeNodes = safeFindById(root, "$YOUTUBE_PACKAGE:id/engagement_panel_close_button")
        for (btn in closeNodes) {
            if (safeIsVisible(btn) && clickUpTree(btn, 3)) return true
        }
        return false
    }

    fun tryCancelAutoplay(root: AccessibilityNodeInfo): Boolean {
        val cancelNodes = safeFindById(root, "$YOUTUBE_PACKAGE:id/autonav_cancel_button")
        for (node in cancelNodes) {
            if (safeIsVisible(node) && clickUpTree(node, 3)) return true
        }
        return false
    }

    fun findWatchPlayerBounds(root: AccessibilityNodeInfo, screenWidthPx: Int, minHeightPx: Int): Rect? {
        val minWidth = (screenWidthPx * 0.6f).toInt()
        for (id in WATCH_PLAYER_IDS) {
            val nodes = safeFindById(root, id)
            for (node in nodes) {
                if (!safeIsVisible(node)) continue
                val rect = safeGetBounds(node) ?: continue
                if (rect.width() >= minWidth && rect.height() >= minHeightPx) return rect
            }
        }
        return null
    }

    fun isAnyModalSheetOpen(root: AccessibilityNodeInfo, minHeightPx: Int): Boolean {
        for (id in MODAL_SHEET_IDS) {
            val nodes = safeFindById(root, id)
            for (n in nodes) {
                if (!safeIsVisible(n)) continue
                val b = safeGetBounds(n) ?: continue
                if (b.height() >= minHeightPx) return true
            }
        }
        return false
    }

    fun findWatchSuggestionsTop(root: AccessibilityNodeInfo, playerBottomPx: Int, defaultHeaderOffsetPx: Int): Int {
        for (id in SUGGESTIONS_ANCHOR_IDS) {
            val nodes = safeFindById(root, id)
            for (n in nodes) {
                if (!safeIsVisible(n)) continue
                val rect = safeGetBounds(n) ?: continue
                if (rect.top >= playerBottomPx) return rect.top
            }
        }
        return playerBottomPx + defaultHeaderOffsetPx
    }

    fun isOnHomeFeed(root: AccessibilityNodeInfo): Boolean {
        if (SEARCH_ACTIVE_IDS.any { id -> hasVisibleNodeById(root, id) }) return false
        if (hasNavigateUpButton(root)) return false

        val pivotBar = findVisiblePivotBar(root) ?: return false
        val tabs = collectPivotTabInfo(pivotBar)
        if (tabs.isNotEmpty()) {
            if (tabs.any { it.label == "home" && it.selected }) return true
            if (tabs.any { it.label != "home" && it.selected }) return false
        }

        return hasVisibleNodeById(root, "$YOUTUBE_PACKAGE:id/youtube_logo") ||
            hasVisibleNodeById(root, "$YOUTUBE_PACKAGE:id/feed_filter_bar") ||
            hasVisibleNodeById(root, "$YOUTUBE_PACKAGE:id/chip_bar")
    }

    fun findHomeFeedOverlayBounds(
        root: AccessibilityNodeInfo,
        screenWidthPx: Int,
        screenHeightPx: Int,
        fallbackTopPx: Int,
        fallbackBottomPx: Int
    ): Rect? {
        var topY = fallbackTopPx
        var foundToolbar = false

        for (id in TOOLBAR_IDS) {
            val nodes = safeFindById(root, id)
            for (n in nodes) {
                if (!safeIsVisible(n)) continue
                val rect = safeGetBounds(n) ?: continue
                if (rect.bottom in 1 until (screenHeightPx / 3)) {
                    topY = rect.bottom
                    foundToolbar = true
                    break
                }
            }
            if (foundToolbar) break
        }

        if (!foundToolbar) {
            val searchRect = findSearchButton(root)?.let { safeGetBounds(it) }
            if (searchRect != null && searchRect.bottom in 1 until (screenHeightPx / 3)) {
                topY = searchRect.bottom + 8
            }
        }

        val pivotRect = findVisiblePivotBar(root)?.let { safeGetBounds(it) }
        val bottomY = if (pivotRect != null && pivotRect.top > topY) pivotRect.top else fallbackBottomPx

        if (bottomY - topY < 160) return null
        return Rect(0, topY, screenWidthPx, bottomY)
    }

    fun findShortsPivotTabBounds(root: AccessibilityNodeInfo, screenHeightPx: Int): Rect? {
        val pivotBar = findVisiblePivotBar(root) ?: return null
        val tabs = collectPivotTabInfo(pivotBar)
        val shortsTab = tabs.firstOrNull { it.label == "shorts" } ?: return null
        val rect = shortsTab.bounds
        if (rect.width() < 20 || rect.height() < 20 || rect.top < (screenHeightPx * 0.6f)) {
            return null
        }
        return rect
    }

    fun clickSearchButton(root: AccessibilityNodeInfo): Boolean {
        val btn = findSearchButton(root) ?: return false
        return clickUpTree(btn, 4)
    }

    private fun findSearchButton(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        for (n in safeFindById(root, "$YOUTUBE_PACKAGE:id/menu_search")) {
            if (safeIsVisible(n)) return n
        }
        for (n in safeFindByText(root, "Search")) {
            if (!safeIsVisible(n)) continue
            val desc = n.contentDescription?.toString()?.trim()?.lowercase() ?: ""
            if (desc == "search" || desc == "search youtube") return n
        }
        return null
    }

    private fun hasNavigateUpButton(root: AccessibilityNodeInfo): Boolean {
        for (n in safeFindByText(root, "Navigate up")) {
            if (!safeIsVisible(n)) continue
            val desc = n.contentDescription?.toString()?.trim()?.lowercase() ?: ""
            if (desc == "navigate up") return true
        }
        return false
    }

    private data class PivotTab(val label: String, val selected: Boolean, val bounds: Rect)

    private fun findVisiblePivotBar(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        for (bar in safeFindById(root, "$YOUTUBE_PACKAGE:id/pivot_bar")) {
            if (safeIsVisible(bar)) return bar
        }
        return null
    }

    private fun collectPivotTabInfo(pivotBar: AccessibilityNodeInfo): List<PivotTab> {
        val result = ArrayList<PivotTab>()
        try {
            val container = if (pivotBar.childCount == 1) pivotBar.getChild(0) ?: pivotBar else pivotBar
            val count = container.childCount.coerceAtMost(8)
            for (i in 0 until count) {
                val tab = container.getChild(i) ?: continue
                if (!safeIsVisible(tab)) continue
                val bounds = safeGetBounds(tab) ?: continue
                val label = extractTabLabel(tab).lowercase()
                if (label.isNotEmpty()) {
                    result.add(PivotTab(label, isNodeOrChildSelected(tab), bounds))
                }
            }
        } catch (_: Exception) {
        }
        return result
    }

    private fun extractTabLabel(node: AccessibilityNodeInfo, depth: Int = 0): String {
        if (depth > 3) return ""
        try {
            val desc = node.contentDescription?.toString()?.trim()
            if (!desc.isNullOrEmpty()) return desc.substringBefore('\n').trim()
            val text = node.text?.toString()?.trim()
            if (!text.isNullOrEmpty()) return text
            for (i in 0 until node.childCount.coerceAtMost(6)) {
                val child = node.getChild(i) ?: continue
                val found = extractTabLabel(child, depth + 1)
                if (found.isNotEmpty()) return found
            }
        } catch (_: Exception) {
        }
        return ""
    }

    private fun isNodeOrChildSelected(node: AccessibilityNodeInfo, depth: Int = 0): Boolean {
        if (depth > 3) return false
        try {
            if (node.isSelected) return true
            for (i in 0 until node.childCount.coerceAtMost(6)) {
                val child = node.getChild(i) ?: continue
                if (isNodeOrChildSelected(child, depth + 1)) return true
            }
        } catch (_: Exception) {
        }
        return false
    }

    private fun containsCommentsHeader(panel: AccessibilityNodeInfo, depth: Int = 0): Boolean {
        if (depth > 5) return false
        try {
            val res = panel.viewIdResourceName?.lowercase() ?: ""
            if (res.contains("comment_composer") || res.contains("comments_composer")) return true
            val t = panel.text?.toString()?.trim()?.lowercase() ?: ""
            val d = panel.contentDescription?.toString()?.trim()?.lowercase() ?: ""
            if (t == "comments" || t == "live chat" || d == "comments" || d == "live chat") return true
            for (i in 0 until panel.childCount.coerceAtMost(12)) {
                val child = panel.getChild(i) ?: continue
                if (containsCommentsHeader(child, depth + 1)) return true
            }
        } catch (_: Exception) {
        }
        return false
    }

    private fun findCloseButtonInSubtree(node: AccessibilityNodeInfo, depth: Int = 0): AccessibilityNodeInfo? {
        if (depth > 6) return null
        try {
            val res = node.viewIdResourceName?.lowercase() ?: ""
            val desc = node.contentDescription?.toString()?.trim()?.lowercase() ?: ""
            if ((res.contains("close") || desc == "close" || desc == "close panel" || desc == "close comments") && safeIsVisible(node)) {
                return node
            }
            for (i in 0 until node.childCount.coerceAtMost(12)) {
                val child = node.getChild(i) ?: continue
                val found = findCloseButtonInSubtree(child, depth + 1)
                if (found != null) return found
            }
        } catch (_: Exception) {
        }
        return null
    }

    private fun hasVisibleNodeById(root: AccessibilityNodeInfo, fullId: String): Boolean {
        return safeFindById(root, fullId).any { safeIsVisible(it) }
    }

    private fun safeFindById(root: AccessibilityNodeInfo, fullId: String): List<AccessibilityNodeInfo> {
        return try {
            root.findAccessibilityNodeInfosByViewId(fullId) ?: emptyList()
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun safeFindByText(root: AccessibilityNodeInfo, text: String): List<AccessibilityNodeInfo> {
        return try {
            root.findAccessibilityNodeInfosByText(text) ?: emptyList()
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun safeIsVisible(node: AccessibilityNodeInfo): Boolean {
        return try {
            node.isVisibleToUser
        } catch (_: Exception) {
            false
        }
    }

    private fun safeGetBounds(node: AccessibilityNodeInfo): Rect? {
        return try {
            val r = Rect()
            node.getBoundsInScreen(r)
            if (r.width() > 0 && r.height() > 0) r else null
        } catch (_: Exception) {
            null
        }
    }

    private fun clickUpTree(node: AccessibilityNodeInfo, maxDepth: Int): Boolean {
        return try {
            var current: AccessibilityNodeInfo? = node
            var depth = 0
            while (current != null && depth < maxDepth) {
                if (current.isClickable && current.isEnabled) {
                    return current.performAction(AccessibilityNodeInfo.ACTION_CLICK)
                }
                current = current.parent
                depth++
            }
            false
        } catch (_: Exception) {
            false
        }
    }
}
