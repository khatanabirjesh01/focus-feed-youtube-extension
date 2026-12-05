package com.focusfeed.app

import com.focusfeed.app.service.YouTubeNodeInspector
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ShieldConfigTest {

    @Test
    fun defaultConfigHasSafePracticalDefaults() {
        val cfg = ShieldConfig()
        assertTrue(cfg.enabled)
        assertTrue(cfg.blockShorts)
        assertTrue(cfg.adSkip)
        assertTrue(cfg.cancelAutoplay)
        assertFalse(cfg.onlySearch)
        assertFalse(cfg.adMute)
        assertFalse(cfg.blockComments)
        assertFalse(cfg.hideWatchSuggestions)
    }

    @Test
    fun skipReadyLabelsMatchOnlyEnabledSkipTexts() {
        assertTrue(YouTubeNodeInspector.isSkipReadyLabel("Skip"))
        assertTrue(YouTubeNodeInspector.isSkipReadyLabel("Skip Ad"))
        assertTrue(YouTubeNodeInspector.isSkipReadyLabel("Skip ads"))
        assertFalse(YouTubeNodeInspector.isSkipReadyLabel("Skip in 4"))
        assertFalse(YouTubeNodeInspector.isSkipReadyLabel("3"))
        assertFalse(YouTubeNodeInspector.isSkipReadyLabel("Skip navigation"))
    }

    @Test
    fun countdownTextsDetectedAsGreyedOutNotClickable() {
        assertTrue(YouTubeNodeInspector.isSkipCountdownText("Skip in 5"))
        assertTrue(YouTubeNodeInspector.isSkipCountdownText("You can skip this ad in 3"))
        assertTrue(YouTubeNodeInspector.isSkipCountdownText("4"))
        assertTrue(YouTubeNodeInspector.isSkipCountdownText("2s"))
        assertFalse(YouTubeNodeInspector.isSkipCountdownText("Skip"))
        assertFalse(YouTubeNodeInspector.isSkipCountdownText("Skip Ad"))
    }

    @Test
    fun adTextMarkersRecognizeModernLithoLabels() {
        assertTrue(YouTubeNodeInspector.isAdTextMarker("Sponsored"))
        assertTrue(YouTubeNodeInspector.isAdTextMarker("Ad · 0:12"))
        assertTrue(YouTubeNodeInspector.isAdTextMarker("Ad 1 of 2"))
        assertTrue(YouTubeNodeInspector.isAdTextMarker("Skip in 3"))
        assertFalse(YouTubeNodeInspector.isAdTextMarker("Quantum Physics Lecture"))
    }

    @Test
    fun compactSkipBoundsRejectFullPlayerContainers() {
        // Real Skip pill in 1080x2400 screen
        assertTrue(YouTubeNodeInspector.isCompactSkipBounds(240, 110, 1080, 2400))
        // Fullscreen / portrait player container (must NOT be clicked as Skip parent)
        assertFalse(YouTubeNodeInspector.isCompactSkipBounds(1080, 620, 1080, 2400))
        assertFalse(YouTubeNodeInspector.isCompactSkipBounds(1080, 240, 1080, 2400))
    }
}
