/**
 * FocusFeed - Content Script (content.js)
 * Production-ready real-time YouTube filter engine (Manifest V3)
 * Runs at document_start
 */

(function () {
  'use strict';

  // =========================================================================
  // 1. Centralized YouTube DOM Selectors
  // =========================================================================
  const SELECTORS = {
    // Primary Feed & Content Containers
    feedContainer: 'ytd-rich-grid-renderer #contents, #contents.ytd-rich-grid-renderer, #contents.ytd-section-list-renderer, ytd-rich-grid-renderer',
    richGridRenderer: 'ytd-rich-grid-renderer',
    primaryContent: '#primary, #content, ytd-page-manager',

    // Targeted Video Cards (Home, Subscriptions, Search, Watch Next Sidebar)
    videoCards: [
      'ytd-rich-item-renderer',
      'ytd-video-renderer',
      'ytd-compact-video-renderer',
      'ytd-grid-video-renderer',
      'yt-lockup-view-model'
    ].join(', '),

    // Shorts Elements (strictly valid element names for closest() lookups)
    shortsShelves: [
      'ytd-reel-shelf-renderer',
      'ytd-rich-shelf-renderer[is-shorts]',
      'ytd-reel-item-renderer'
    ].join(', '),
    shortsLink: 'a[href*="/shorts/"]',
    shortsSidebar: [
      'ytd-guide-entry-renderer:has(a[title="Shorts"])',
      'ytd-guide-entry-renderer:has(a[href^="/shorts"])',
      'ytd-mini-guide-entry-renderer[aria-label="Shorts"]',
      'ytd-mini-guide-entry-renderer:has(a[href^="/shorts"])'
    ].join(', '),

    // Comments & Live Chat Elements
    comments: '#comments, ytd-comments, ytd-live-chat-frame, #chat, #chatframe, ytd-live-chat-renderer',

    // Inner Card Metadata Extractors (includes modern 2024-2026 YouTube view models)
    cardTitle: [
      '#video-title',
      '#video-title-link',
      'a#video-title',
      'span#video-title',
      'yt-formatted-string#video-title',
      'h3.ytd-compact-video-renderer #video-title',
      '.yt-lockup-metadata-view-model__title',
      '.yt-lockup-view-model__title',
      'h3 a#video-title',
      'h3 a',
      'a[aria-label][href*="watch"]',
      'h3'
    ].join(', '),

    channelName: [
      'ytd-channel-name #text',
      'ytd-channel-name yt-formatted-string',
      '#channel-name #text',
      '#byline-container #text',
      'ytd-channel-name a',
      '#channel-name a',
      '.yt-lockup-metadata-view-model__subtitle',
      '.yt-lockup-view-model__subtitles',
      'a.yt-core-attributed-string__link'
    ].join(', '),

    channelLink: [
      'ytd-channel-name a[href]',
      '#channel-name a[href]',
      '#byline-container a[href]',
      'a.yt-simple-endpoint[href*="/@"]',
      'a.yt-simple-endpoint[href*="/channel/"]',
      'a.yt-simple-endpoint[href*="/c/"]',
      'a.yt-simple-endpoint[href*="/user/"]',
      'a.yt-core-attributed-string__link[href*="/@"]',
      'a.yt-core-attributed-string__link[href*="/channel/"]'
    ].join(', '),

    // Watch Page Main Video Player (NEVER HIDE)
    mainPlayer: [
      '#movie_player',
      '#player',
      '#player-container',
      'ytd-watch-flexy #player-container',
      '#player-container-outer',
      'ytd-player'
    ].join(', ')
  };

  // =========================================================================
  // 2. State & In-Memory Configuration
  // =========================================================================
  let config = Object.assign({}, DEFAULT_CONFIG);
  let mutationTimeout = null;
  let feedBannerDismissed = false;
  let lastEvaluatedStats = {
    hiddenCount: 0,
    visibleCount: 0,
    totalCards: 0
  };

  // =========================================================================
  // 3. Layer 1: Hard UI & Format Toggles (CSS-First at document_start)
  // =========================================================================

  /**
   * Applies or removes classes on document.documentElement (<html>)
   * before first paint so blocked UI elements never flash.
   */
  function applyLayer1Classes(cfg) {
    const docEl = document.documentElement;
    if (!docEl) return;

    if (cfg.enabled) {
      docEl.classList.add('ff-enabled');

      if (cfg.blockShorts) {
        docEl.classList.add('ff-block-shorts');
      } else {
        docEl.classList.remove('ff-block-shorts');
      }

      if (cfg.onlySearch) {
        docEl.classList.add('ff-only-search');
      } else {
        docEl.classList.remove('ff-only-search');
      }

      if (cfg.blockWatchSuggestions) {
        docEl.classList.add('ff-block-watch-suggestions');
      } else {
        docEl.classList.remove('ff-block-watch-suggestions');
      }

      if (cfg.blockComments) {
        docEl.classList.add('ff-block-comments');
      } else {
        docEl.classList.remove('ff-block-comments');
      }
    } else {
      // Master toggle OFF: remove all classes
      docEl.classList.remove(
        'ff-enabled',
        'ff-block-shorts',
        'ff-only-search',
        'ff-block-watch-suggestions',
        'ff-block-comments'
      );
    }

    updatePageContextClasses();
    updateSearchOnlyPlaceholder(cfg);
  }

  /**
   * Updates contextual page classes on documentElement:
   * - ff-is-home-page when on youtube.com/ (path === '/' and no v= query)
   * - ff-is-watch-page when on youtube.com/watch (path === '/watch' or has v= query)
   */
  function updatePageContextClasses() {
    const docEl = document.documentElement;
    if (!docEl) return;
    const isHomePage = (window.location.pathname === '/' || window.location.pathname === '') &&
                       !window.location.search.includes('v=');
    const isWatchPage = window.location.pathname === '/watch' || window.location.search.includes('v=');

    if (isHomePage) {
      docEl.classList.add('ff-is-home-page');
    } else {
      docEl.classList.remove('ff-is-home-page');
    }

    if (isWatchPage) {
      docEl.classList.add('ff-is-watch-page');
    } else {
      docEl.classList.remove('ff-is-watch-page');
    }
  }

  /**
   * Manages the clean distraction-free "Search Only" placeholder on the home page.
   */
  function updateSearchOnlyPlaceholder(cfg) {
    const existing = document.getElementById('ff-only-search-container');
    const isHomePage = (window.location.pathname === '/' || window.location.pathname === '') &&
                       !window.location.search.includes('v=');

    if (cfg && cfg.enabled && cfg.onlySearch && isHomePage) {
      if (!existing) {
        const homeContainer = document.querySelector('ytd-browse[page-subtype="home"] #primary, ytd-browse[page-subtype="home"], #primary');
        if (homeContainer) {
          const box = document.createElement('div');
          box.id = 'ff-only-search-container';
          box.className = 'ff-only-search-container';
          box.innerHTML = `
            <div class="ff-only-search-icon">🔍</div>
            <h2 class="ff-only-search-title">Search Only Mode</h2>
            <p class="ff-only-search-desc">Home feed is hidden to eliminate mindless browsing. Use the search bar above to find content with intention.</p>
          `;
          homeContainer.prepend(box);
        }
      }
    } else {
      if (existing) {
        existing.remove();
      }
    }
  }

  /**
   * Checks if the active Short on a /shorts/ page belongs to an Always-Allow channel.
   */
  function isCurrentShortAllowed(cfg) {
    if (!cfg || !cfg.alwaysAllowChannels || !cfg.alwaysAllowChannels.length) return false;

    const channelSelectors = [
      'ytd-reel-video-renderer[is-active] ytd-reel-player-header-renderer ytd-channel-name a',
      'ytd-reel-video-renderer[is-active] ytd-reel-player-header-renderer #channel-name a',
      'ytd-reel-video-renderer[is-active] a.yt-simple-endpoint[href*="/@"]',
      'ytd-reel-video-renderer[is-active] a[href*="/channel/"]',
      'ytd-reel-player-header-renderer a.yt-simple-endpoint[href*="/@"]',
      'yt-reel-channel-bar-renderer a[href*="/@"]',
      '#shorts-container ytd-channel-name a'
    ];

    let foundChannel = null;
    for (const sel of channelSelectors) {
      const el = document.querySelector(sel);
      if (el) {
        const name = (el.textContent || '').trim();
        const href = (el.getAttribute('href') || el.href || '').trim();
        let handle = '';
        if (href.includes('/@')) {
          const idx = href.indexOf('/@');
          handle = href.substring(idx + 1).split('/')[0].split('?')[0].toLowerCase();
        }
        foundChannel = {
          name,
          href,
          handle: handle.startsWith('@') ? handle : (handle ? '@' + handle : '')
        };
        break;
      }
    }

    if (!foundChannel) return false;

    // Check if channel is blocked
    if (cfg.blockedChannels && cfg.blockedChannels.length) {
      for (const blocked of cfg.blockedChannels) {
        if (matchesChannelRule(blocked, foundChannel)) {
          return false;
        }
      }
    }

    // Check if channel is in Always-Allow
    for (const allowed of cfg.alwaysAllowChannels) {
      if (matchesChannelRule(allowed, foundChannel)) {
        return true;
      }
    }

    return false;
  }

  let shortsRedirectTimer = null;

  /**
   * If Shorts blocker is enabled and user is on a /shorts/* URL:
   * Checks if the short belongs to an Always-Allow channel.
   * If allowlisted, lets it play! If not, redirects to home.
   */
  function checkShortsRedirect(cfg) {
    if (!cfg.enabled || !cfg.blockShorts) return;

    const pathname = window.location.pathname || '';
    if (!pathname.startsWith('/shorts/') && pathname !== '/shorts') {
      if (shortsRedirectTimer) clearInterval(shortsRedirectTimer);
      return;
    }

    // Generic /shorts directory without specific video: redirect
    if (pathname === '/shorts' || pathname === '/shorts/') {
      window.location.replace('https://www.youtube.com/');
      return;
    }

    // If channel is already verified as allowed, let it play
    if (isCurrentShortAllowed(cfg)) {
      return;
    }

    // Allow a short window (up to 800ms) for YouTube to hydrate the reel header
    let checks = 0;
    if (shortsRedirectTimer) clearInterval(shortsRedirectTimer);

    shortsRedirectTimer = setInterval(() => {
      checks++;
      if (isCurrentShortAllowed(cfg)) {
        clearInterval(shortsRedirectTimer);
        return; // Always-Allow channel: permit playback!
      }

      const reelHeader = document.querySelector(
        'ytd-reel-video-renderer[is-active] ytd-reel-player-header-renderer, ytd-reel-player-header-renderer'
      );

      if (reelHeader || checks >= 8) {
        clearInterval(shortsRedirectTimer);
        if (!isCurrentShortAllowed(cfg)) {
          window.location.replace('https://www.youtube.com/');
        }
      }
    }, 100);
  }

  // =========================================================================
  // 4. Metadata Extraction from Video Cards
  // =========================================================================

  /**
   * Extracts metadata (title, channelName, channelHref, channelHandle, isShort)
   * from a target video card element.
   */
  function extractCardMetadata(card) {
    // 1. Title
    const titleEl = card.querySelector(SELECTORS.cardTitle);
    const title = (
      (titleEl && (titleEl.textContent || titleEl.getAttribute('title') || titleEl.getAttribute('aria-label'))) ||
      ''
    ).trim();

    // 2. Byline Text & Containers
    const bylineEls = card.querySelectorAll(
      'ytd-channel-name, #channel-name, #byline-container, .yt-lockup-metadata-view-model__subtitle, .yt-lockup-view-model__subtitles'
    );
    let bylineText = '';
    bylineEls.forEach(el => {
      const t = (el.textContent || '').trim();
      if (t && !bylineText.includes(t)) {
        bylineText += (bylineText ? ' ' : '') + t;
      }
    });

    // 3. Extract All Channel Links & Collaborators
    const channelLinks = card.querySelectorAll(
      'ytd-channel-name a, #channel-name a, #byline-container a, .yt-lockup-metadata-view-model__subtitle a, a.yt-core-attributed-string__link, a[href*="/@"], a[href*="/channel/"], a[href*="/c/"], a[href*="/user/"], a#avatar-link'
    );

    const collaborators = [];
    const allHrefs = [];
    const allHandles = [];

    channelLinks.forEach(linkEl => {
      const href = (linkEl.getAttribute('href') || linkEl.href || '').trim();
      let name = (linkEl.textContent || linkEl.getAttribute('title') || linkEl.getAttribute('aria-label') || '').trim();
      let handle = '';

      if (href.includes('/@')) {
        const idx = href.indexOf('/@');
        handle = href.substring(idx + 1).split('/')[0].split('?')[0].toLowerCase();
        if (!handle.startsWith('@')) handle = '@' + handle;
      }

      if (!name && handle) {
        name = handle.replace(/^@/, '');
      }

      if (href && !allHrefs.includes(href)) {
        allHrefs.push(href);
      }
      if (handle && !allHandles.includes(handle)) {
        allHandles.push(handle);
      }

      if (name || href || handle) {
        const exists = collaborators.some(c => (c.name === name && c.href === href) || (c.handle && c.handle === handle));
        if (!exists) {
          collaborators.push({ name, href, handle });
        }
      }
    });

    // 4. Primary Channel (Prioritize named collaborator, then byline/channel-name container)
    const namedCollab = collaborators.find(c => c.name && c.name.trim() && !c.name.startsWith('@'));
    const handledCollab = collaborators.find(c => c.handle && c.handle.trim());
    const hrefCollab = collaborators.find(c => c.href && c.href.trim());
    const fallbackChannelEl = card.querySelector(SELECTORS.channelName);
    const fallbackName = (fallbackChannelEl ? fallbackChannelEl.textContent || '' : '').trim();

    const primaryName = (namedCollab ? namedCollab.name : (fallbackName || (handledCollab ? handledCollab.handle.replace(/^@/, '') : (bylineText || '')))).trim();
    const primaryHandle = (handledCollab ? handledCollab.handle : (primaryName ? '@' + primaryName.replace(/\s+/g, '').toLowerCase() : ''));
    const primaryHref = (hrefCollab ? hrefCollab.href : (primaryHandle ? '/' + primaryHandle : ''));

    // 5. Byline Tokens (Split by collaboration delimiters)
    const bylineTokens = [];
    if (bylineText) {
      const parts = bylineText.split(/\s*(?:,|&|\band\b|\bwith\b|\bfeat\.?\b|\bft\.?\b|\bx\b|\+)\s*/i);
      parts.forEach(p => {
        const clean = p.trim().toLowerCase();
        if (clean && clean.length >= 2 && !bylineTokens.includes(clean)) {
          bylineTokens.push(clean);
        }
      });
    }

    // 6. Snippet / Description
    const snippetEl = card.querySelector('#description-text, .yt-lockup-metadata-view-model__description, .metadata-snippet-container, ytd-video-meta-block');
    const snippet = (snippetEl ? snippetEl.textContent || '' : '').trim();

    // 7. Is Shorts video?
    let isShort = false;
    try {
      const shortsAnchor = card.querySelector(SELECTORS.shortsLink);
      const isShortUrl = shortsAnchor && (
        (shortsAnchor.getAttribute('href') || '').includes('/shorts/') ||
        (shortsAnchor.href || '').includes('/shorts/')
      );
      const isReelShelf = Boolean(
        card.closest('ytd-reel-shelf-renderer') ||
        card.closest('ytd-rich-shelf-renderer[is-shorts]') ||
        card.closest('ytd-reel-item-renderer')
      );
      isShort = Boolean(isShortUrl || isReelShelf);
    } catch (_) {
      isShort = false;
    }

    return {
      title,
      channel: {
        name: primaryName,
        href: primaryHref,
        handle: primaryHandle
      },
      bylineText,
      bylineTokens,
      collaborators,
      allHrefs,
      allHandles,
      snippet,
      isShort
    };
  }

  /**
   * Verifies whether an element is inside or part of the main video player.
   * Safety guard to guarantee the watch player is NEVER hidden.
   */
  function isMainPlayerElement(el) {
    if (!el) return false;
    return Boolean(el.closest(SELECTORS.mainPlayer));
  }

  // =========================================================================
  // 5. Layer 2: Video Card Filtering (Strict Top-Down Precedence)
  // =========================================================================

  /**
   * Evaluates a single card in strict top-down precedence order:
   * 1. Blocked Channels & Collaborations -> HIDE
   *    (Checks primary channel, collaborators, joint bylines, title mentions, and snippets)
   * 2. Always-Allow Channels (PRIMITIVE / SUPREME OVERRIDE) -> SHOW
   *    (Overrides Shorts blocker, blocked keywords, and field filters)
   * 3. Shorts Blocker -> HIDE (for non-allowed channels)
   * 4. Custom Blocked Keywords -> HIDE
   * 5. Field Filter (3-State) -> SHOW / HIDE via classifyVideo
   *
   * @param {Element} card
   * @param {Object} [passedMetadata]
   * @returns {{action: 'SHOW'|'HIDE', reason: string, isAlwaysAllow?: boolean}}
   */
  function evaluateCard(card, passedMetadata = null) {
    // Never hide main player
    if (isMainPlayerElement(card)) {
      return { action: 'SHOW', reason: 'Main player' };
    }

    const metadata = passedMetadata || extractCardMetadata(card);
    const { title, channel, isShort } = metadata;

    // Guard: If card is an unhydrated skeleton, do not hide it
    if (!title && !channel.name && !metadata.bylineText) {
      return { action: 'SHOW', reason: 'Unhydrated card' };
    }

    // -----------------------------------------------------------------------
    // RULE 1: Blocked Channels & Collaborations (runs first for channels)
    // "when a channel is collaborating with other channel block it too then :
    // for example if pj explained is blocked channel and under some video this
    // channel has collaborated with some other channel : like pj explained and pj ,
    // still block that channel. because it is in block list , also check if a
    // channel is somewhere else :"
    // -----------------------------------------------------------------------
    if (config.blockedChannels && config.blockedChannels.length > 0) {
      for (const blockedChannel of config.blockedChannels) {
        const matchResult = matchesChannelOrCollab(blockedChannel, metadata);
        if (matchResult && matchResult.matched) {
          const displayTarget = getRuleTarget(blockedChannel);
          card.removeAttribute('data-ff-allow');
          card.removeAttribute('data-ff-is-short');
          return {
            action: 'HIDE',
            reason: `Blocked Channel (${matchResult.location}): ${displayTarget}`
          };
        }
      }
    }

    // -----------------------------------------------------------------------
    // RULE 2: Always-Allow Channels (PRIMITIVE / SUPREME OVERRIDE)
    // If not blocked by a collaborating channel, Always-Allow channels SHOW immediately!
    // Overrides Shorts blocker, custom blocked keywords, and field filters!
    // -----------------------------------------------------------------------
    if (config.alwaysAllowChannels && config.alwaysAllowChannels.length > 0) {
      for (const allowedChannel of config.alwaysAllowChannels) {
        if (
          matchesChannelRule(allowedChannel, channel) ||
          (metadata.collaborators && metadata.collaborators.some(c => matchesChannelRule(allowedChannel, c)))
        ) {
          const displayTarget = getRuleTarget(allowedChannel);
          card.setAttribute('data-ff-allow', 'true');
          card.removeAttribute('data-ff-is-short');
          card.removeAttribute('data-ff-hidden');
          return {
            action: 'SHOW',
            reason: `Always-Allow Channel: ${displayTarget}`,
            isAlwaysAllow: true
          };
        }
      }
    }

    // -----------------------------------------------------------------------
    // RULE 3: Shorts check (For non-allowed channels)
    // If Shorts Blocker is ON, shorts are hidden
    // -----------------------------------------------------------------------
    if (config.blockShorts && isShort) {
      card.setAttribute('data-ff-is-short', 'true');
      card.removeAttribute('data-ff-allow');
      return { action: 'HIDE', reason: 'Shorts content' };
    } else {
      card.removeAttribute('data-ff-is-short');
    }

    // Title and Channel text for keyword evaluation
    const combinedText = `${title} ${channel.name} ${metadata.bylineText || ''} ${metadata.snippet || ''}`.toLowerCase();

    // -----------------------------------------------------------------------
    // RULE 4: Custom Blocked Keywords
    // HIDE if title or channel matches user-added keyword
    // (case-insensitive, word-boundary regex \b).
    // -----------------------------------------------------------------------
    if (config.blockedKeywords && config.blockedKeywords.length > 0) {
      for (const item of config.blockedKeywords) {
        if (!isRuleEnabled(item)) continue;
        const kw = getRuleTarget(item);
        if (!kw || !kw.trim()) continue;
        const regex = getWordBoundaryRegex(kw.trim());
        if (regex && regex.test(combinedText)) {
          return { action: 'HIDE', reason: `Custom Blocked Keyword: "${kw}"` };
        }
      }
    }

    // -----------------------------------------------------------------------
    // RULE 5: Field Filter (3-State per Field: Off | Allow | Block)
    // Evaluated via standalone classifyVideo function (with full card metadata)
    // -----------------------------------------------------------------------
    if (config.fields) {
      const classification = classifyVideo(title, channel.name, config.fields, metadata);
      return {
        action: classification.action,
        reason: classification.reason
      };
    }

    // Default: Show
    return { action: 'SHOW', reason: 'Default show' };
  }

  /**
   * Scans and filters video cards on the page.
   * Uses data-ff-checked attribute to avoid redundant re-processing during scrolling.
   *
   * @param {boolean} forceRecheck - If true, re-evaluates all cards regardless of data-ff-checked
   */
  function filterAllCards(forceRecheck = false) {
    if (!config.enabled) {
      // If disabled, reveal any previously hidden cards
      const hiddenCards = document.querySelectorAll('[data-ff-hidden="true"], [data-ff-is-short="true"], [data-ff-allow="true"]');
      hiddenCards.forEach(c => {
        c.removeAttribute('data-ff-hidden');
        c.removeAttribute('data-ff-is-short');
        c.removeAttribute('data-ff-allow');
      });
      removeEmptyFeedGuard();
      lastEvaluatedStats = { hiddenCount: 0, visibleCount: 0, totalCards: 0 };
      return;
    }

    // Select candidate cards
    const cards = document.querySelectorAll(SELECTORS.videoCards);
    let hiddenCount = 0;
    let visibleCount = 0;
    let totalCards = 0;

    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];

      // Never touch main player
      if (isMainPlayerElement(card)) continue;

      // Avoid double-processing inner view models when an outer container exists
      if (
        card.tagName.toLowerCase() === 'yt-lockup-view-model' &&
        card.closest('ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer')
      ) {
        continue;
      }

      totalCards++;

      // If already evaluated and not forced, count existing state and skip
      if (!forceRecheck && card.dataset.ffChecked === 'true') {
        if (card.dataset.ffHidden === 'true' || card.dataset.ffIsShort === 'true') {
          hiddenCount++;
        } else {
          visibleCount++;
        }
        continue;
      }

      const metadata = extractCardMetadata(card);
      const { title, channel } = metadata;

      // Has YouTube populated the card's channel / byline / handle info?
      const hasChannelInfo = Boolean(
        (channel && channel.name && channel.name.trim()) ||
        (channel && channel.handle && channel.handle.trim()) ||
        (metadata.bylineText && metadata.bylineText.trim()) ||
        (metadata.allHandles && metadata.allHandles.length > 0) ||
        (metadata.allHrefs && metadata.allHrefs.length > 0)
      );

      // CRITICAL HYDRATION GUARD: If neither title nor channel info is ready yet,
      // the card is still hydrating in YouTube's Polymer/DOM.
      // Do NOT mark as permanently checked, so that as soon as YouTube injects the
      // channel/byline/handle, the card will be evaluated with full channel metadata!
      if (!title || !hasChannelInfo) {
        if (title || metadata.isShort) {
          const prelimDecision = evaluateCard(card, metadata);
          if (prelimDecision.action === 'HIDE') {
            card.setAttribute('data-ff-hidden', 'true');
            card.setAttribute('data-ff-filter-reason', prelimDecision.reason);
            hiddenCount++;
          }
        }
        continue;
      }

      // Mark as fully checked only when BOTH title and channel metadata are present!
      card.setAttribute('data-ff-checked', 'true');

      // Evaluate card against strict precedence
      const decision = evaluateCard(card, metadata);

      if (decision.action === 'HIDE') {
        card.setAttribute('data-ff-hidden', 'true');
        card.setAttribute('data-ff-filter-reason', decision.reason);
        card.removeAttribute('data-ff-allow');
        hiddenCount++;
      } else {
        card.removeAttribute('data-ff-hidden');
        card.removeAttribute('data-ff-filter-reason');
        if (decision.isAlwaysAllow) {
          card.setAttribute('data-ff-allow', 'true');
          card.removeAttribute('data-ff-is-short');
        } else {
          card.removeAttribute('data-ff-allow');
        }
        visibleCount++;
      }
    }

    lastEvaluatedStats = {
      hiddenCount,
      visibleCount,
      totalCards
    };

    // Check Empty Feed Guard
    checkEmptyFeedGuard(hiddenCount, visibleCount);
  }

  // =========================================================================
  // 6. Empty Feed Guard Banner (Home Page Notification)
  // =========================================================================

  /**
   * If 20+ cards are hidden on Home while fewer than 4 remain visible,
   * shows a dismissible top banner so the page does not look broken.
   */
  function checkEmptyFeedGuard(hiddenCount, visibleCount) {
    const isHome = window.location.pathname === '/' || window.location.pathname === '';
    if (!isHome || feedBannerDismissed) {
      removeEmptyFeedGuard();
      return;
    }

    if (hiddenCount >= 20 && visibleCount < 4) {
      renderEmptyFeedGuard(hiddenCount, visibleCount);
    } else {
      removeEmptyFeedGuard();
    }
  }

  /**
   * Renders the Empty Feed Guard banner at the top of the feed.
   */
  function renderEmptyFeedGuard(hiddenCount, visibleCount) {
    if (document.getElementById('focusfeed-empty-guard')) {
      // Update counts if banner already exists
      const countEl = document.querySelector('#focusfeed-empty-guard .ff-hidden-count');
      if (countEl) countEl.textContent = hiddenCount;
      const visEl = document.querySelector('#focusfeed-empty-guard .ff-visible-count');
      if (visEl) visEl.textContent = visibleCount;
      return;
    }

    const banner = document.createElement('div');
    banner.id = 'focusfeed-empty-guard';
    banner.innerHTML = `
      <div class="ff-guard-content">
        <div class="ff-guard-icon">🎯</div>
        <div class="ff-guard-text">
          <strong>FocusFeed:</strong> Filtered <span class="ff-count-highlight ff-hidden-count">${hiddenCount}</span> videos on your Home feed based on active rules (<span class="ff-visible-count">${visibleCount}</span> visible).
        </div>
      </div>
      <div class="ff-guard-actions">
        <button id="ff-guard-dismiss-btn" class="ff-guard-dismiss-btn">Dismiss</button>
        <button id="ff-guard-close-btn" class="ff-guard-close-btn" title="Close banner">&times;</button>
      </div>
    `;

    // Attach dismissal listeners
    banner.querySelector('#ff-guard-dismiss-btn').addEventListener('click', () => {
      feedBannerDismissed = true;
      removeEmptyFeedGuard();
    });

    banner.querySelector('#ff-guard-close-btn').addEventListener('click', () => {
      feedBannerDismissed = true;
      removeEmptyFeedGuard();
    });

    // Insertion target: rich-grid contents or primary feed
    const container = document.querySelector(SELECTORS.feedContainer) ||
                      document.querySelector(SELECTORS.primaryContent) ||
                      document.body;

    if (container) {
      container.insertBefore(banner, container.firstChild);
    }
  }

  function removeEmptyFeedGuard() {
    const existing = document.getElementById('focusfeed-empty-guard');
    if (existing) {
      existing.remove();
    }
  }

  // =========================================================================
  // 7. Debounced MutationObserver & SPA Event Handlers
  // =========================================================================

  /**
   * Schedules a debounced filtering run (150ms) to process dynamically appended
   * cards without scroll lag.
   */
  function scheduleCardFilter(forceRecheck = false) {
    if (mutationTimeout) {
      clearTimeout(mutationTimeout);
    }
    mutationTimeout = setTimeout(() => {
      filterAllCards(forceRecheck);
    }, 150);
  }

  /**
   * Observes dynamic DOM mutations as user scrolls or navigates.
   */
  const observer = new MutationObserver((mutations) => {
    // Check if new cards were added OR if cards were hydrated with channel/byline/titles
    let hasRelevantNodes = false;
    for (let i = 0; i < mutations.length; i++) {
      const added = mutations[i].addedNodes;
      if (added && added.length > 0) {
        for (let j = 0; j < added.length; j++) {
          const node = added[j];
          if (node.nodeType === Node.ELEMENT_NODE) {
            if (
              node.matches &&
              (node.matches(SELECTORS.videoCards) ||
               node.matches(SELECTORS.shortsShelves) ||
               node.matches('ytd-channel-name, #channel-name, #byline-container, yt-formatted-string, a[href*="/@"], a[href*="/channel/"], a#avatar-link') ||
               node.querySelector(SELECTORS.videoCards) ||
               node.querySelector('ytd-channel-name, #channel-name, a[href*="/@"], a#avatar-link'))
            ) {
              hasRelevantNodes = true;
              break;
            }
          } else if (node.nodeType === Node.TEXT_NODE && node.textContent && node.textContent.trim()) {
            // Text node inserted (e.g. channel name text populated inside ytd-channel-name)
            hasRelevantNodes = true;
            break;
          }
        }
      }
      if (hasRelevantNodes) break;
    }

    if (hasRelevantNodes) {
      scheduleCardFilter(false);
    }
  });

  /**
   * Handles YouTube SPA Navigation lifecycle.
   */
  function handleSpaNavigation() {
    checkShortsRedirect(config);
    updatePageContextClasses();
    updateSearchOnlyPlaceholder(config);
    // Reset banner dismissal when navigating to new page
    feedBannerDismissed = false;
    // Force recheck on new page navigation
    scheduleCardFilter(true);
    // Re-attach ad observer if player was mounted/swapped during SPA navigation
    ensureAdDebugCapture();
    ensureAdPlayerObserver();
    processAdPlayback();
  }

  // =========================================================================
  // 8. YouTube Video Ad Auto-Skip & Fast-Forward Engine
  // =========================================================================
  const AD_SELECTORS = {
    activeAdPlayer: [
      '#movie_player.ad-showing',
      '#movie_player.ad-interrupting',
      '.html5-video-player.ad-showing',
      '.html5-video-player.ad-interrupting'
    ].join(', '),
    adOverlayControls: [
      '.ytp-ad-preview-container',
      '.ytp-preview-ad',
      '.ytp-ad-preview-text',
      '.ytp-preview-ad__text',
      '.ytp-ad-skip-button-container',
      '.ytp-skip-ad',
      '.ytp-ad-duration-remaining',
      '.ytp-ad-simple-ad-badge',
      '.ytp-ad-timed-pie-countdown-container',
      '.ytp-ad-text',
      '.ytp-ad-player-overlay-instream-info',
      '.ytp-ad-player-overlay-layout__ad-info-container',
      '.ytp-ad-player-overlay-skip-or-preview',
      '.ytp-ad-player-overlay-layout__skip-or-preview-container'
    ].join(', '),
    previewContainers: [
      '.ytp-ad-preview-container',
      '.ytp-preview-ad',
      '.ytp-ad-preview-text',
      '.ytp-preview-ad__text'
    ].join(', '),
    countdownElements: [
      '.ytp-ad-preview-container',
      '.ytp-preview-ad',
      '.ytp-ad-preview-text',
      '.ytp-preview-ad__text',
      '.ytp-ad-timed-pie-countdown-container',
      '.ytp-ad-timed-pie-countdown'
    ].join(', '),
    skipSlots: [
      '.ytp-ad-skip-button-slot',
      '.ytp-ad-player-overlay-skip-or-preview',
      '.ytp-ad-player-overlay-layout__skip-or-preview-container',
      '.ytp-skip-ad'
    ].join(', '),
    skipButtons: [
      'button.ytp-skip-ad-button',
      '.ytp-skip-ad-button',
      'button.ytp-ad-skip-button',
      '.ytp-ad-skip-button',
      'button.ytp-ad-skip-button-modern',
      '.ytp-ad-skip-button-modern',
      'button[id^="skip-button"]',
      '[id^="skip-button"] button',
      '[id^="skip-button"][role="button"]',
      '[id^="skip-button"] [role="button"]',
      '.ytp-skip-ad button',
      '.ytp-ad-skip-button-container button',
      '.ytp-ad-skip-button-slot button',
      '.ytp-ad-player-overlay-skip-or-preview button',
      '.ytp-ad-player-overlay-layout__skip-or-preview-container button',
      '.ytp-ad-survey-interstitial-action-button',
      'button[aria-label^="Skip" i]',
      '[role="button"][aria-label^="Skip" i]',
      'button[class*="skip-ad"]',
      'button[class*="ad-skip"]',
      '[role="button"][class*="skip-ad"]',
      '[role="button"][class*="ad-skip"]'
    ].join(', '),
    overlayCloseButtons: [
      '.ytp-ad-overlay-close-button',
      '.ytp-ad-overlay-close-container button'
    ].join(', ')
  };

  const adState = {
    inAd: false,
    sawAdShowingClass: false,
    adStartedAt: 0,
    savedPlaybackRate: null,
    video: null,
    skipClickedAt: 0,
    lastSkipClickAt: 0,
    lastClickedBtn: null,
    lastOverlayCloseAt: 0,
    lastFallbackSeekAt: 0,
    fallbackSeekAttempts: 0,
    fallbackBoostActive: false,
    lastObservedTime: 0,
    lastObservedDuration: 0,
    lastNormalTime: 0,
    lastNormalDuration: 0
  };

  let observedAdPlayer = null;
  let adPlayerObserver = null;
  let adCheckQueued = false;
  let adFastPollTimer = null;
  let isApplyingAdMedia = false;

  /**
   * Returns true only when an element and its ancestor chain are laid out and visible.
   */
  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    let curr = el;
    while (curr && curr !== document.documentElement) {
      if (curr.hasAttribute && curr.hasAttribute('hidden')) {
        return false;
      }
      const style = window.getComputedStyle(curr);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.visibility === 'collapse' ||
        parseFloat(style.opacity) === 0
      ) {
        return false;
      }
      curr = curr.parentElement;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  /**
   * Collects only visually rendered text inside an element, ignoring hidden/zero-opacity countdown spans.
   */
  function collectVisibleText(node) {
    if (!node) return '';
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue || '';
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    if (node.hasAttribute && (node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true')) {
      return '';
    }
    const style = window.getComputedStyle(node);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse' ||
      parseFloat(style.opacity) === 0
    ) {
      return '';
    }
    let out = '';
    for (let i = 0; i < node.childNodes.length; i++) {
      const part = collectVisibleText(node.childNodes[i]);
      if (part) out += (out ? ' ' : '') + part;
    }
    return out;
  }

  /**
   * Checks whether text represents an active greyed-out/countdown timer rather than a ready Skip action.
   */
  function isSkipCountdownText(rawText) {
    const clean = (rawText || '').replace(/\s+/g, ' ').trim();
    if (!clean) return false;
    if (/^\d+(?:\s*s)?$/i.test(clean)) return true;
    if (/^\d+:\d+$/.test(clean)) return true;
    if (/\bskip\b.*\bin\s+\d+/i.test(clean)) return true;
    if (/\bin\s+\d+\s*(?:s|sec|seconds?)?\b/i.test(clean)) return true;
    if (/\bcan\s+skip\b/i.test(clean)) return true;
    if (/\bvideo\s+(?:will\s+)?plays?\s+after\b/i.test(clean)) return true;
    if (/\bad\s+(?:will\s+)?ends?\b/i.test(clean)) return true;
    if (/^(?:skip\s*)?\d+\b/i.test(clean) || /\b\d+\s*(?:s|sec|seconds?)$/i.test(clean)) return true;
    return false;
  }

  /**
   * Checks that a skip button and its container chain are enabled and laid out.
   */
  function isControlInteractable(el, stopAt) {
    if (!el || !el.isConnected) return false;
    if (el.getAttribute && el.getAttribute('aria-hidden') === 'true') return false;
    let curr = el;
    while (curr && curr !== document.documentElement) {
      if (
        curr.disabled === true ||
        curr.inert === true ||
        (curr.hasAttribute && (curr.hasAttribute('disabled') || curr.hasAttribute('inert') || curr.hasAttribute('hidden'))) ||
        (curr.getAttribute && curr.getAttribute('aria-disabled') === 'true')
      ) {
        return false;
      }
      const style = window.getComputedStyle(curr);
      const opacity = parseFloat(style.opacity);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.visibility === 'collapse' ||
        (!isNaN(opacity) && opacity <= 0.05)
      ) {
        return false;
      }
      if (curr === stopAt) break;
      curr = curr.parentElement;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  /**
   * Queries selectors across standard DOM and any open Shadow DOM subtrees inside root.
   */
  function queryAllDeep(root, selector) {
    const results = [];
    if (!root || !root.querySelectorAll) return results;
    const direct = root.querySelectorAll(selector);
    for (let i = 0; i < direct.length; i++) results.push(direct[i]);

    const walkShadows = (node) => {
      if (!node || !node.querySelectorAll) return;
      const all = node.querySelectorAll('*');
      for (let i = 0; i < all.length; i++) {
        if (all[i].shadowRoot) {
          const shadowHits = all[i].shadowRoot.querySelectorAll(selector);
          for (let j = 0; j < shadowHits.length; j++) results.push(shadowHits[j]);
          walkShadows(all[i].shadowRoot);
        }
      }
    };
    walkShadows(root);
    return results;
  }

  /**
   * Returns true if an active countdown preview or pie timer is still visible inside or beside the skip slot.
   */
  function hasVisibleCountdownInSlot(el, hasExplicitSkipLabel) {
    if (!el) return false;

    const isActiveCountdownNode = (cd) => {
      if (!isElementVisible(cd)) return false;
      const cdText = collectVisibleText(cd).replace(/\s+/g, ' ').trim();
      if (isSkipCountdownText(cdText)) return true;
      // Only treat an empty/non-text pie SVG as blocking if the button does NOT already show an explicit Skip label
      if (!hasExplicitSkipLabel && cd.matches('.ytp-ad-timed-pie-countdown-container, .ytp-ad-timed-pie-countdown')) {
        return true;
      }
      return false;
    };

    const insideCountdowns = el.querySelectorAll(AD_SELECTORS.countdownElements);
    for (let i = 0; i < insideCountdowns.length; i++) {
      if (isActiveCountdownNode(insideCountdowns[i])) return true;
    }

    const slot = el.closest(AD_SELECTORS.skipSlots);
    if (slot) {
      const slotCountdowns = slot.querySelectorAll(AD_SELECTORS.countdownElements);
      for (let i = 0; i < slotCountdowns.length; i++) {
        const cd = slotCountdowns[i];
        if (cd === el || el.contains(cd)) continue;
        if (isActiveCountdownNode(cd)) return true;
      }
    }
    return false;
  }

  /**
   * Resolves the active YouTube player and its primary HTML5 video element.
   */
  function getActivePlayerAndVideo() {
    let player = document.querySelector(AD_SELECTORS.activeAdPlayer);
    if (!player) {
      const candidates = document.querySelectorAll('#movie_player, .html5-video-player');
      for (let i = 0; i < candidates.length; i++) {
        const p = candidates[i];
        if (isElementVisible(p)) {
          player = p;
          break;
        }
      }
      if (!player) {
        player = document.getElementById('movie_player') || document.querySelector('.html5-video-player');
      }
    }
    if (!player) return { player: null, video: null };

    let video = player.querySelector('video.html5-main-video');
    if (!video || video.readyState === 0) {
      const videos = player.querySelectorAll('video');
      for (let i = 0; i < videos.length; i++) {
        const v = videos[i];
        if (v.readyState > 0 && isFinite(v.duration) && v.duration > 0 && (!v.paused || !video)) {
          video = v;
          break;
        }
      }
      if (!video && videos.length > 0) video = videos[0];
    }
    return { player, video };
  }

  /**
   * Detects whether an interrupting video ad is currently active inside player.
   * Avoids false positives from empty/banner containers in .ytp-ad-module.
   */
  function isVideoAdActive(player) {
    if (!player) return false;
    if (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting')) {
      return true;
    }

    // If this ad session entered via .ad-showing/.ad-interrupting and YouTube just removed it,
    // treat the ad as ended immediately so fading overlays never delay restoring playback state.
    if (adState.inAd && adState.sawAdShowingClass) {
      return false;
    }

    const controls = player.querySelectorAll(AD_SELECTORS.adOverlayControls);
    for (let i = 0; i < controls.length; i++) {
      const ctrl = controls[i];
      if (ctrl.closest('.ytp-ad-overlay-container, .ytp-ad-overlay-slot')) continue;
      if (isElementVisible(ctrl) && (ctrl.textContent.trim().length > 0 || ctrl.querySelector('button'))) {
        return true;
      }
    }
    return false;
  }

  /**
   * Validates that a skip button candidate is visible, enabled, clickable, and no longer counting down.
   */
  function isClickableSkipButton(el, player, isExplicitSkipSelector = false) {
    if (!el || !el.matches) return false;
    const isInteractiveTag = el.matches('button, [role="button"], a[role="button"], a');
    const isKnownSkipClass = el.matches('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-ad-survey-interstitial-action-button');
    if (!isInteractiveTag && !(isExplicitSkipSelector && isKnownSkipClass)) {
      return false;
    }
    if (el.closest('.ytp-chrome-bottom, .ytp-chrome-top')) return false;
    if (!isControlInteractable(el, player)) return false;
    if (el.closest(AD_SELECTORS.previewContainers)) return false;

    const elStyle = window.getComputedStyle(el);
    if (elStyle.pointerEvents === 'none') return false;

    const visibleText = collectVisibleText(el).replace(/\s+/g, ' ').trim();
    const aria = (el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
    const title = (el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();

    if (isSkipCountdownText(visibleText) || isSkipCountdownText(aria) || isSkipCountdownText(title)) {
      return false;
    }

    const hasExplicitSkipLabel = /^skip(?:\s+ads?)?$/i.test(visibleText) || /^skip(?:\s+ads?)?$/i.test(aria);
    if (!visibleText && !aria && !title && !(isExplicitSkipSelector && isKnownSkipClass)) {
      return false;
    }

    if (hasVisibleCountdownInSlot(el, hasExplicitSkipLabel)) return false;

    return true;
  }

  /**
   * Finds the visible, clickable Skip Ad button inside the active player once any countdown has ended.
   */
  function findVisibleSkipButton(player) {
    const scope = player || document;
    const candidates = queryAllDeep(scope, AD_SELECTORS.skipButtons);

    for (let i = 0; i < candidates.length; i++) {
      let btn = candidates[i];
      if (!btn.matches('button, [role="button"], a[role="button"], .ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern')) {
        const inner = btn.querySelector('button, [role="button"], a[role="button"], .ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern');
        if (inner) btn = inner;
      }
      if (isClickableSkipButton(btn, player, true)) {
        return btn;
      }
    }

    // Fallback: match visible buttons inside player/ad overlays (and open shadow roots) by explicit Skip label
    const overlayButtons = queryAllDeep(scope, 'button, [role="button"], a');
    for (let i = 0; i < overlayButtons.length; i++) {
      const btn = overlayButtons[i];
      if (!isClickableSkipButton(btn, player, false)) continue;
      const text = collectVisibleText(btn).replace(/\s+/g, ' ').trim();
      const aria = (btn.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      if (/^skip(?:\s+ads?)?$/i.test(text) || /^skip(?:\s+ads?)?$/i.test(aria)) {
        return btn;
      }
    }

    return null;
  }

  /**
   * Triggers a Skip button click via the page MAIN-world helper first, with local DOM fallback.
   */
  function triggerSkipButtonClick(btn) {
    if (!btn) return false;
    try {
      btn.setAttribute('data-ff-skip-target', '1');
      btn.removeAttribute('data-ff-skip-handled');
      document.dispatchEvent(new CustomEvent('ff-skip-ad-request'));
      const handledInMainWorld = btn.getAttribute('data-ff-skip-handled') === '1';
      btn.removeAttribute('data-ff-skip-target');
      btn.removeAttribute('data-ff-skip-handled');
      if (handledInMainWorld) {
        return true;
      }
    } catch (_) {
      try {
        btn.removeAttribute('data-ff-skip-target');
        btn.removeAttribute('data-ff-skip-handled');
      } catch (__) {}
    }

    try {
      const rect = btn.getBoundingClientRect();
      const clientX = rect.left + rect.width / 2;
      const clientY = rect.top + rect.height / 2;
      const baseOpts = {
        bubbles: true,
        cancelable: true,
        composed: true,
        view: window,
        clientX,
        clientY,
        screenX: clientX,
        screenY: clientY,
        button: 0,
        buttons: 1
      };

      if (typeof PointerEvent === 'function') {
        btn.dispatchEvent(new PointerEvent('pointerover', baseOpts));
        btn.dispatchEvent(new PointerEvent('pointerenter', Object.assign({}, baseOpts, { bubbles: false })));
        btn.dispatchEvent(new PointerEvent('pointerdown', baseOpts));
      }
      btn.dispatchEvent(new MouseEvent('mouseover', baseOpts));
      btn.dispatchEvent(new MouseEvent('mousedown', baseOpts));
      if (typeof PointerEvent === 'function') {
        btn.dispatchEvent(new PointerEvent('pointerup', Object.assign({}, baseOpts, { buttons: 0 })));
      }
      btn.dispatchEvent(new MouseEvent('mouseup', Object.assign({}, baseOpts, { buttons: 0 })));
      btn.click();
      return true;
    } catch (_) {
      try {
        btn.click();
        return true;
      } catch (__) {
        return false;
      }
    }
  }

  /**
   * Closes static banner overlay ads on top of regular videos.
   */
  function dismissStaticOverlayAds(player) {
    if (!player) return;
    const now = Date.now();
    if ((now - adState.lastOverlayCloseAt) < 400) return;
    const closeButtons = player.querySelectorAll(AD_SELECTORS.overlayCloseButtons);
    for (let i = 0; i < closeButtons.length; i++) {
      const btn = closeButtons[i];
      if (isControlInteractable(btn, player)) {
        triggerSkipButtonClick(btn);
        adState.lastOverlayCloseAt = now;
      }
    }
  }

  function syncAdFastPoll(active) {
    if (active && config.enabled && config.adSkip) {
      if (!adFastPollTimer) {
        adFastPollTimer = setInterval(processAdPlayback, 50);
      }
    } else if (adFastPollTimer) {
      clearInterval(adFastPollTimer);
      adFastPollTimer = null;
    }
  }

  function accelerateAdVideo(video, targetRate) {
    if (!video || !isFinite(targetRate) || targetRate <= 1) return;
    if (adState.savedPlaybackRate === null) {
      adState.savedPlaybackRate = isFinite(video.playbackRate) && video.playbackRate > 0 ? video.playbackRate : 1.0;
    }
    if (video.playbackRate !== targetRate) {
      isApplyingAdMedia = true;
      try {
        video.playbackRate = targetRate;
      } finally {
        isApplyingAdMedia = false;
      }
    }
  }

  function restoreAdPlaybackRate(video) {
    if (adState.savedPlaybackRate === null) return;
    isApplyingAdMedia = true;
    try {
      if (video) video.playbackRate = adState.savedPlaybackRate;
      if (adState.video && adState.video !== video) adState.video.playbackRate = adState.savedPlaybackRate;
      adState.savedPlaybackRate = null;
    } finally {
      isApplyingAdMedia = false;
    }
  }

  function resetAdSkipTracking() {
    adState.skipClickedAt = 0;
    adState.lastSkipClickAt = 0;
    adState.lastClickedBtn = null;
    adState.lastFallbackSeekAt = 0;
    adState.fallbackSeekAttempts = 0;
    adState.fallbackBoostActive = false;
  }

  function restoreAdMediaState(currentVideo) {
    const target = currentVideo || adState.video;
    restoreAdPlaybackRate(target);
    syncAdFastPoll(false);

    adState.inAd = false;
    adState.sawAdShowingClass = false;
    adState.adStartedAt = 0;
    adState.video = null;
    resetAdSkipTracking();
    adState.lastObservedTime = 0;
    adState.lastObservedDuration = 0;
  }

  function processAdPlayback() {
    if (isApplyingAdMedia) return;
    adCheckQueued = false;
    try {
      const { player, video } = getActivePlayerAndVideo();

      if (!config.enabled || (!config.adSkip && !config.adFastForward)) {
        if (adState.inAd || adState.savedPlaybackRate !== null) {
          restoreAdMediaState(video);
        }
        return;
      }

      if (!player || !video) {
        if (adState.inAd || adState.savedPlaybackRate !== null) {
          restoreAdMediaState(null);
        }
        return;
      }

      if (config.adSkip) {
        dismissStaticOverlayAds(player);
      }

      const adShowing = isVideoAdActive(player);
      if (!adShowing) {
        if (adState.inAd || adState.savedPlaybackRate !== null) {
          restoreAdMediaState(video);
        }
        if (isFinite(video.currentTime)) adState.lastNormalTime = video.currentTime;
        if (isFinite(video.duration) && video.duration > 0) adState.lastNormalDuration = video.duration;
        return;
      }

      adState.video = video;
      const now = Date.now();
      const dur = isFinite(video.duration) ? video.duration : 0;
      const cur = isFinite(video.currentTime) ? video.currentTime : 0;

      // Detect ad pod transitions (e.g. Ad 1 of 2 -> Ad 2 of 2 without .ad-showing dropping)
      const isPodTransition = adState.inAd && (
        (adState.lastObservedTime > 1.2 && cur < adState.lastObservedTime - 1.0) ||
        (dur > 0 && adState.lastObservedDuration > 0 && Math.abs(dur - adState.lastObservedDuration) > 0.5)
      );

      if (!adState.inAd || isPodTransition) {
        if (isPodTransition && adState.fallbackBoostActive && !config.adFastForward) {
          restoreAdPlaybackRate(video);
        }
        adState.inAd = true;
        adState.sawAdShowingClass = player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting');
        adState.adStartedAt = now;
        resetAdSkipTracking();
      } else if (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting')) {
        adState.sawAdShowingClass = true;
      }
      if (dur > 0) adState.lastObservedDuration = dur;

      syncAdFastPoll(true);

      // 1. Auto-Skip Video Ads: Wait through greyed-out timer, then remove ad the instant Skip is clickable
      if (config.adSkip) {
        const skipBtn = findVisibleSkipButton(player);
        if (skipBtn) {
          if (skipBtn !== adState.lastClickedBtn || (now - adState.lastSkipClickAt) >= 250) {
            triggerSkipButtonClick(skipBtn);
            adState.lastClickedBtn = skipBtn;
            adState.lastSkipClickAt = now;
            if (!adState.skipClickedAt) {
              adState.skipClickedAt = now;
            }
          }

          // Fallback when Skip is already clickable and YouTube ignored synthetic click (>= 250ms)
          const clickIgnored = Boolean(
            adState.skipClickedAt &&
            (now - adState.skipClickedAt) >= 250
          );

          if (clickIgnored) {
            const stillOnMainTimeline = adState.lastNormalDuration > 0 &&
              Math.abs(dur - adState.lastNormalDuration) < 0.2 &&
              Math.abs(cur - adState.lastNormalTime) < 1.5 &&
              (now - adState.adStartedAt) < 800;

            if (
              video.readyState >= 1 &&
              dur > 0 &&
              !stillOnMainTimeline &&
              !video.seeking &&
              adState.fallbackSeekAttempts < 2 &&
              (now - adState.lastFallbackSeekAt) >= 250
            ) {
              adState.fallbackBoostActive = true;
              let bufferedEnd = dur;
              try {
                if (video.buffered && video.buffered.length > 0) {
                  bufferedEnd = video.buffered.end(video.buffered.length - 1);
                }
              } catch (_) {}

              const desiredEnd = adState.fallbackSeekAttempts === 0 ? Math.max(0, dur - 0.1) : dur;
              const targetTime = (dur - 0.5 <= bufferedEnd)
                ? desiredEnd
                : Math.max(cur, bufferedEnd - 0.1);

              if (cur < targetTime - 0.05) {
                isApplyingAdMedia = true;
                try {
                  video.currentTime = targetTime;
                  if (video.paused && !video.ended) {
                    video.play().catch(() => {});
                  }
                } finally {
                  isApplyingAdMedia = false;
                }
              }
              adState.lastFallbackSeekAt = now;
              adState.fallbackSeekAttempts++;
            } else if (adState.fallbackSeekAttempts >= 2) {
              adState.fallbackBoostActive = true;
            }
          }
        } else {
          resetAdSkipTracking();
          if (!config.adFastForward) {
            restoreAdPlaybackRate(video);
          }
        }
      } else {
        resetAdSkipTracking();
      }

      adState.lastObservedTime = isFinite(video.currentTime) ? video.currentTime : cur;

      // 2. Ad Fast-Forward (or fallback boost if clickable skip was ignored)
      const ffRate = parseFloat(config.adFastForwardRate) || 4;
      if (config.adFastForward && ffRate > 1) {
        const targetRate = adState.fallbackBoostActive ? Math.max(ffRate, 16) : ffRate;
        accelerateAdVideo(video, targetRate);
      } else if (adState.fallbackBoostActive) {
        accelerateAdVideo(video, 16);
      } else {
        restoreAdPlaybackRate(video);
      }
    } catch (_) {}
  }

  function queueAdCheck() {
    if (adCheckQueued) return;
    adCheckQueued = true;
    requestAnimationFrame(processAdPlayback);
  }

  function isAdUiMutationTarget(target) {
    if (!target) return false;
    const el = target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement;
    if (!el || !el.closest) return false;
    return Boolean(
      el.closest('.video-ads, .ytp-ad-module, .ytp-skip-ad, .ytp-ad-skip-button-slot, .ytp-ad-player-overlay-layout__skip-or-preview-container, .ytp-ad-player-overlay-skip-or-preview')
    );
  }

  function ensureAdPlayerObserver() {
    const { player } = getActivePlayerAndVideo();
    if (!player || player === observedAdPlayer) return;

    if (adPlayerObserver) {
      adPlayerObserver.disconnect();
    }
    observedAdPlayer = player;
    adPlayerObserver = new MutationObserver((mutations) => {
      if (!config.enabled || (!config.adSkip && !config.adFastForward)) return;
      const hasAdClass = player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting');
      if (hasAdClass !== adState.inAd) {
        processAdPlayback();
        return;
      }

      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        if (isAdUiMutationTarget(m.target)) {
          // Run synchronously (0ms delay) whenever ad overlay or skip button UI mutates
          processAdPlayback();
          return;
        }
      }

      if (adState.inAd) {
        queueAdCheck();
      }
    });
    adPlayerObserver.observe(player, {
      attributes: true,
      attributeFilter: ['class', 'style', 'disabled', 'aria-disabled', 'aria-hidden', 'hidden', 'inert'],
      childList: true,
      characterData: true,
      subtree: true
    });
  }

  // =========================================================================
  // 8b. Passive Ad Debug Capture (Snapshots + Click Logs to chrome.storage)
  // =========================================================================
  const AD_DEBUG_STORAGE_KEY = 'ffAdDebugLog';
  const adDebugState = {
    active: false,
    startPerf: 0,
    postAdTailUntil: 0,
    session: null,
    sessionsCache: [],
    lastHtml: '',
    lastText: '',
    lastSnapAt: 0,
    flushTimer: null,
    observedPlayer: null,
    observer: null,
    listenersAttached: false
  };

  function summarizeDebugElement(el) {
    if (!el || !el.tagName) return String(el);
    const cls = typeof el.className === 'string' && el.className.trim()
      ? '.' + el.className.trim().split(/\s+/).slice(0, 5).join('.')
      : '';
    return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + cls;
  }

  function persistAdDebugSessions() {
    if (!adDebugState.session) return;
    const current = adDebugState.session;
    const merged = [current].concat(
      adDebugState.sessionsCache.filter(s => s && s.id !== current.id)
    ).slice(0, 2);
    adDebugState.sessionsCache = merged;
    try {
      chrome.storage.local.set({
        [AD_DEBUG_STORAGE_KEY]: {
          updatedAt: new Date().toISOString(),
          sessions: merged
        }
      });
    } catch (_) {}
  }

  function scheduleAdDebugFlush(immediate = false) {
    if (adDebugState.flushTimer) {
      clearTimeout(adDebugState.flushTimer);
      adDebugState.flushTimer = null;
    }
    if (immediate) {
      persistAdDebugSessions();
      return;
    }
    adDebugState.flushTimer = setTimeout(() => {
      adDebugState.flushTimer = null;
      persistAdDebugSessions();
    }, 150);
  }

  function captureAdDebugSnapshot(player, reason) {
    if (!player || !adDebugState.session) return;
    const adsEl = player.querySelector('.video-ads');
    const html = adsEl ? adsEl.outerHTML : '[missing .video-ads]';
    const text = adsEl ? (adsEl.innerText || adsEl.textContent || '').replace(/\s+/g, ' ').trim() : '';
    const now = Date.now();

    if (html === adDebugState.lastHtml && reason !== 'start' && reason !== 'end') {
      return;
    }
    // Avoid flooding snapshot list from 60fps SVG dashoffset animations when visible text hasn't changed
    if (reason === 'mutation' && text === adDebugState.lastText && (now - adDebugState.lastSnapAt) < 350) {
      return;
    }

    adDebugState.lastHtml = html;
    adDebugState.lastText = text;
    adDebugState.lastSnapAt = now;

    const video = player.querySelector('video.html5-main-video') || player.querySelector('video');
    const snap = {
      reason,
      tMs: Math.round(performance.now() - adDebugState.startPerf),
      playerClass: player.className,
      video: video ? {
        duration: isFinite(video.duration) ? Number(video.duration.toFixed(2)) : null,
        currentTime: isFinite(video.currentTime) ? Number(video.currentTime.toFixed(2)) : null,
        readyState: video.readyState,
        paused: Boolean(video.paused)
      } : null,
      text,
      outerHTML: html
    };

    const snaps = adDebugState.session.snapshots;
    if (snaps.length >= 12) {
      // Preserve initial greyed-out snapshot [0] and evict oldest middle entry
      snaps.splice(1, 1);
    }
    snaps.push(snap);
    scheduleAdDebugFlush(reason === 'start' || reason === 'end');
  }

  function handleAdDebugState(player, reason = 'mutation') {
    if (!config.adDebugMode || !player) return;
    const isAdShowing = player.classList.contains('ad-showing');

    if (isAdShowing && !adDebugState.active) {
      adDebugState.active = true;
      adDebugState.startPerf = performance.now();
      adDebugState.postAdTailUntil = 0;
      adDebugState.lastHtml = '';
      adDebugState.lastText = '';
      adDebugState.lastSnapAt = 0;
      adDebugState.session = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        startedAtIso: new Date().toISOString(),
        endedAtIso: null,
        url: window.location.href,
        snapshots: [],
        events: []
      };

      try {
        chrome.storage.local.get({ [AD_DEBUG_STORAGE_KEY]: null }, (res) => {
          const prev = res && res[AD_DEBUG_STORAGE_KEY];
          if (prev && Array.isArray(prev.sessions)) {
            adDebugState.sessionsCache = prev.sessions;
          }
          if (adDebugState.session) {
            captureAdDebugSnapshot(player, 'start');
          }
        });
      } catch (_) {
        captureAdDebugSnapshot(player, 'start');
      }
      return;
    }

    if (isAdShowing && adDebugState.active) {
      captureAdDebugSnapshot(player, reason);
      return;
    }

    if (!isAdShowing && adDebugState.active) {
      adDebugState.active = false;
      adDebugState.postAdTailUntil = Date.now() + 1500;
      if (adDebugState.session) {
        adDebugState.session.endedAtIso = new Date().toISOString();
        captureAdDebugSnapshot(player, 'end');
      }
    }
  }

  function attachAdDebugClickListeners() {
    if (adDebugState.listenersAttached) return;
    adDebugState.listenersAttached = true;
    const types = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'];
    for (let i = 0; i < types.length; i++) {
      document.addEventListener(types[i], (e) => {
        if (!config.adDebugMode || !adDebugState.session) return;
        if (!adDebugState.active && Date.now() > adDebugState.postAdTailUntil) return;

        const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
        const inPlayer = Boolean(
          (e.target && e.target.closest && e.target.closest('#movie_player, .html5-video-player')) ||
          path.some(n => n && n.matches && n.matches('#movie_player, .html5-video-player'))
        );
        if (!inPlayer) return;

        if (adDebugState.session.events.length < 60) {
          adDebugState.session.events.push({
            tMs: Math.round(performance.now() - adDebugState.startPerf),
            type: e.type,
            isTrusted: Boolean(e.isTrusted),
            composedPath0: summarizeDebugElement(path.length ? path[0] : e.target),
            target: summarizeDebugElement(e.target),
            clientX: Math.round(e.clientX || 0),
            clientY: Math.round(e.clientY || 0),
            buttons: typeof e.buttons === 'number' ? e.buttons : null
          });
          scheduleAdDebugFlush(e.type === 'click');
        }
      }, true);
    }
  }

  function ensureAdDebugCapture() {
    if (!config.adDebugMode) return;
    attachAdDebugClickListeners();

    const player = document.getElementById('movie_player') || document.querySelector('.html5-video-player');
    if (!player) return;

    if (player !== adDebugState.observedPlayer) {
      if (adDebugState.observer) {
        adDebugState.observer.disconnect();
      }
      adDebugState.observedPlayer = player;
      adDebugState.observer = new MutationObserver(() => {
        handleAdDebugState(player, 'mutation');
      });
      adDebugState.observer.observe(player, {
        attributes: true,
        attributeFilter: ['class', 'style', 'disabled', 'aria-disabled', 'aria-hidden', 'hidden', 'inert'],
        childList: true,
        characterData: true,
        subtree: true
      });
    }

    handleAdDebugState(player, 'poll');
  }

  // =========================================================================
  // 9. Storage & Runtime Messaging Listeners
  // =========================================================================

  /**
   * Merges stored settings with DEFAULT_CONFIG and ensures required fields exist.
   */
  function applyStoredConfig(stored) {
    config = Object.assign({}, DEFAULT_CONFIG, stored);
    if (typeof config.adSkip !== 'boolean') config.adSkip = DEFAULT_CONFIG.adSkip;
    if (typeof config.adFastForward !== 'boolean') config.adFastForward = DEFAULT_CONFIG.adFastForward;
    if (typeof config.adDebugMode !== 'boolean') config.adDebugMode = DEFAULT_CONFIG.adDebugMode;
    if (config.fields && typeof config.fields === 'object') {
      for (const [id, defaultField] of Object.entries(DEFAULT_FIELDS)) {
        if (!config.fields[id]) config.fields[id] = defaultField;
      }
    }
  }

  // Listen to storage changes to re-evaluate immediately without reloading
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    const changedKeys = Object.keys(changes || {});
    if (changedKeys.length > 0 && changedKeys.every(k => k === AD_DEBUG_STORAGE_KEY)) {
      return;
    }

    chrome.storage.local.get(DEFAULT_CONFIG, (stored) => {
      applyStoredConfig(stored);
      applyLayer1Classes(config);
      checkShortsRedirect(config);
      // Re-evaluate all visible/checked cards immediately
      filterAllCards(true);
      // Re-evaluate active ad playback immediately (including restoring rate if disabled)
      processAdPlayback();
      ensureAdDebugCapture();
    });
  });

  // Listen for messages from popup (e.g. requesting live statistics)
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request && request.action === 'GET_STATS') {
      sendResponse({
        hiddenCount: lastEvaluatedStats.hiddenCount,
        visibleCount: lastEvaluatedStats.visibleCount,
        totalCards: lastEvaluatedStats.totalCards,
        url: window.location.href
      });
    }
    return true;
  });

  // =========================================================================
  // 10. Initialization (Runs at document_start)
  // =========================================================================

  function initialize() {
    // 1. Initial Storage Retrieval
    chrome.storage.local.get(DEFAULT_CONFIG, (stored) => {
      applyStoredConfig(stored);

      // Apply Layer 1 toggles immediately on document.documentElement
      applyLayer1Classes(config);

      // Check Shorts URL redirect
      checkShortsRedirect(config);

      // Start observing DOM mutations
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true
      });

      // Filter cards and attach player ad observer when DOM content is ready
      const onDomReady = () => {
        filterAllCards(true);
        ensureAdDebugCapture();
        ensureAdPlayerObserver();
        processAdPlayback();
      };

      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', onDomReady);
      } else {
        onDomReady();
      }

      // React immediately to video metadata, playback, time, or rate changes during ad playback
      const onAdVideoEvent = (e) => {
        if (isApplyingAdMedia || !config.enabled || (!config.adSkip && !config.adFastForward)) return;
        if (e.target && e.target.tagName === 'VIDEO') {
          ensureAdPlayerObserver();
          if (e.type === 'timeupdate' && !adState.inAd) return;
          if (e.type === 'ratechange' || e.type === 'play' || e.type === 'playing' || (e.type === 'timeupdate' && adState.inAd)) {
            processAdPlayback();
          } else {
            queueAdCheck();
          }
        }
      };
      document.addEventListener('loadedmetadata', onAdVideoEvent, true);
      document.addEventListener('durationchange', onAdVideoEvent, true);
      document.addEventListener('play', onAdVideoEvent, true);
      document.addEventListener('playing', onAdVideoEvent, true);
      document.addEventListener('ratechange', onAdVideoEvent, true);
      document.addEventListener('timeupdate', onAdVideoEvent, true);
      document.addEventListener('ended', onAdVideoEvent, true);

      // Start continuous background ad detection, auto-skip, and fast-forward processing
      setInterval(() => {
        ensureAdDebugCapture();
        ensureAdPlayerObserver();
        processAdPlayback();
      }, 150);
    });

    // 2. Attach SPA Navigation Listeners (YouTube Custom Events)
    window.addEventListener('yt-navigate-start', () => {
      checkShortsRedirect(config);
    });
    window.addEventListener('yt-navigate-finish', handleSpaNavigation);
    window.addEventListener('popstate', handleSpaNavigation);
  }

  // Execute initialization
  initialize();

})();
