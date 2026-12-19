// Global JS Error Logger for diagnostics
window.addEventListener('error', function(e) {
  const errDiv = document.createElement('div');
  errDiv.style.position = 'fixed';
  errDiv.style.top = '0';
  errDiv.style.left = '0';
  errDiv.style.width = '100%';
  errDiv.style.backgroundColor = '#ef4444';
  errDiv.style.color = '#ffffff';
  errDiv.style.padding = '12px';
  errDiv.style.zIndex = '99999';
  errDiv.style.fontSize = '0.9rem';
  errDiv.style.fontFamily = 'monospace';
  errDiv.style.whiteSpace = 'pre-wrap';
  errDiv.innerHTML = `<strong>JS ERROR:</strong> ${e.message} at ${e.filename}:${e.lineno}:${e.colno}`;
  document.body.appendChild(errDiv);
});

// Active Database
let timelineData = [];
let chaptersData = [];
let sectionsData = [];
let searchIndexData = null;
let toastTimer = null;

// Application State
const state = {
  activeTab: 'dashboard',
  theme: 'dark',

  // Explorer State
  selectedChapterId: 'ch2',
  selectedSectionId: null,
  explorerBaseVersion: '1994',
  explorerTargetVersion: 'Latest',
  explorerDiffMode: false,

  // Compare Engine State
  compareChapterFilter: 'all',
  compareSectionId: 'sec66',
  compareVersionA: '1994',
  compareVersionB: 'Latest',
  compareLayout: 'inline',

  // Timeline State
  selectedTimelineIndex: 0,
  timelineChapterFilter: 'all',

  // Search, Reader & Site Typography State
  globalSearchQuery: '',
  searchChapterFilter: 'all',
  readerSearchQuery: '',
  readerChapterFilter: 'all',
  readerTierFilter: 'all',
  readerActiveSecId: null,
  readerMatchedList: [],
  siteFontSize: 16,

  // Bookmarks (section IDs)
  bookmarks: []
};

// Initialize Application
document.addEventListener('DOMContentLoaded', async () => {
  await loadDatabase();
  initPreferences();
  initTheme();
  setupEventListeners();
  renderAll();
});

// ==========================================
// DATA LOADING & PREFERENCES
// ==========================================

async function loadDatabase() {
  const DB_VERSION = '1.2.0';
  const savedVersion = localStorage.getItem('goa-panchayat-db-version');

  if (savedVersion !== DB_VERSION) {
    localStorage.removeItem('goa-panchayat-db');
    localStorage.setItem('goa-panchayat-db-version', DB_VERSION);
  }

  const localDb = localStorage.getItem('goa-panchayat-db');

  if (localDb) {
    try {
      const db = JSON.parse(localDb);
      timelineData = db.timeline || [];
      chaptersData = db.chapters || [];
      sectionsData = db.sections || [];
      updateDbStatusIndicator(true);
      return;
    } catch (e) {
      console.error('Error parsing custom database, resetting to default...', e);
      localStorage.removeItem('goa-panchayat-db');
    }
  }

  try {
    const response = await fetch('data/structure.json?v=1.2.0');
    if (response.ok) {
      const db = await response.json();
      timelineData = db.timeline || [];
      chaptersData = db.chapters || [];
      sectionsData = db.sections || [];
      updateDbStatusIndicator(false);
      return;
    }
  } catch (e) {
    console.error('Failed to fetch database structure from data/structure.json:', e);
  }

  updateDbStatusIndicator(false, true);
}

async function ensureSearchIndexLoaded() {
  if (searchIndexData) return searchIndexData;
  const response = await fetch('data/search_index.json?v=1.2.0');
  if (response.ok) {
    searchIndexData = await response.json();
  }
  return searchIndexData;
}

async function loadSectionDetails(sectionId) {
  const section = sectionsData.find(s => s.id === sectionId);
  if (!section) return null;

  if (section.versions && Object.keys(section.versions).length > 1) {
    return section;
  }

  section.versions = section.versions || {};
  section.history = section.history || [];

  try {
    const response = await fetch(`data/sections/${sectionId}.json?v=1.2.0`);
    if (response.ok) {
      const data = await response.json();
      section.versions = data.versions || {};
      section.history = data.history || [];
    }
  } catch (e) {
    console.error(`Failed to load details for section ${sectionId}:`, e);
  }

  if ((!section.history || section.history.length === 0) && section.amendedYears && section.amendedYears.length > 0) {
    section.history = section.amendedYears.map(yr => {
      const milestone = timelineData.find(m => m.year === yr);
      return {
        year: yr,
        act: milestone ? milestone.actNumber : `Act of ${yr}`,
        details: milestone ? ((milestone.keyChanges && milestone.keyChanges.find(k => k.includes(section.number))) || milestone.description) : `Amended in ${yr}`
      };
    });
  }

  if (section.versions && section.versions.Latest) {
    const baseYear = (section.insertedYear || 1994).toString();
    const hasAmendments = section.amendedYears && section.amendedYears.length > 0;

    if (!section.versions[baseYear] && (section.insertedYear || 1994) <= 1994) {
      section.versions[baseYear] = section.versions.Latest
        .replace(/\[([^\]]+)\]/g, '$1')
        .replace(/\{([^\}]+)\}/g, '$1');
    }

    if (hasAmendments) {
      section.amendedYears.forEach(year => {
        const yStr = year.toString();
        if (!section.versions[yStr]) {
          section.versions[yStr] = section.versions.Latest;
        }
      });
    }
  }

  return section;
}

function initPreferences() {
  try {
    const savedBookmarks = JSON.parse(localStorage.getItem('goa-tracker-bookmarks') || '[]');
    if (Array.isArray(savedBookmarks)) {
      state.bookmarks = savedBookmarks;
    }
  } catch {
    state.bookmarks = [];
  }

  const savedFont = parseInt(localStorage.getItem('goa-site-font-size') || '16', 10);
  if (!Number.isNaN(savedFont) && savedFont >= 13 && savedFont <= 20) {
    state.siteFontSize = savedFont;
  }

  applySiteTypography();
  renderBookmarksPopover();
}

function applySiteTypography() {
  document.documentElement.style.fontSize = `${state.siteFontSize}px`;
  ['site-font-dec', 'mobile-font-dec'].forEach(id => {
    const btn = document.getElementById(id);
    if (btn) btn.disabled = state.siteFontSize <= 13;
  });
  ['site-font-inc', 'mobile-font-inc'].forEach(id => {
    const btn = document.getElementById(id);
    if (btn) btn.disabled = state.siteFontSize >= 20;
  });
}

function stepSiteFontSize(delta) {
  const next = Math.min(20, Math.max(13, state.siteFontSize + delta));
  if (next === state.siteFontSize) return;
  state.siteFontSize = next;
  localStorage.setItem('goa-site-font-size', state.siteFontSize.toString());
  applySiteTypography();
}

function toggleBookmark(secId) {
  const idx = state.bookmarks.indexOf(secId);
  if (idx === -1) {
    state.bookmarks.unshift(secId);
    showToast('Section added to Bookmarks');
  } else {
    state.bookmarks.splice(idx, 1);
    showToast('Removed from Bookmarks');
  }
  localStorage.setItem('goa-tracker-bookmarks', JSON.stringify(state.bookmarks));
  renderBookmarksPopover();
}

function formatChapterShort(title) {
  return String(title || '').replace(/^Chapter\s+/i, 'Ch ');
}

function splitChapterTitle(title) {
  const shortTitle = formatChapterShort(title);
  const idx = shortTitle.indexOf(':');
  if (idx === -1) return { code: shortTitle, name: '' };
  return {
    code: shortTitle.slice(0, idx).trim(),
    name: shortTitle.slice(idx + 1).trim()
  };
}

function getChapterLabelText(chapterId) {
  if (!chapterId || chapterId === 'all') return 'All Chapters';
  const ch = chaptersData.find(c => c.id === chapterId);
  return ch ? formatChapterShort(ch.title) : 'All Chapters';
}

const ALL_PICKER_IDS = [
  'reader-chapter',
  'explorer-chapter',
  'explorer-base',
  'explorer-target',
  'compare-chapter',
  'compare-section',
  'compare-version-a',
  'compare-version-b',
  'compare-mode',
  'timeline-chapter',
  'search-chapter'
];

function closePickerById(pickerId) {
  const picker = document.getElementById(`${pickerId}-picker`);
  const btn = document.getElementById(`${pickerId}-btn`);
  if (picker) picker.classList.remove('open');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

function closeAllPickers(exceptId = null) {
  ALL_PICKER_IDS.forEach(id => {
    if (id !== exceptId) closePickerById(id);
  });
}

function bindThemedPicker(pickerId) {
  const picker = document.getElementById(`${pickerId}-picker`);
  const btn = document.getElementById(`${pickerId}-btn`);
  const backdrop = document.getElementById(`${pickerId}-backdrop`);
  const closeBtn = document.getElementById(`${pickerId}-close`);
  if (!picker || !btn || picker.dataset.bound === '1') return;

  picker.dataset.bound = '1';
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeAllPickers(pickerId);
    const isOpen = picker.classList.toggle('open');
    btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  });
  if (backdrop) backdrop.addEventListener('click', () => closePickerById(pickerId));
  if (closeBtn) closeBtn.addEventListener('click', () => closePickerById(pickerId));
}

function buildThemedPickerHtml({ id, label, compact = true, right = false, modalTitle = 'Select Option' }) {
  const btnClass = compact ? 'chapter-picker-btn chapter-picker-btn-compact' : 'chapter-picker-btn';
  const menuClasses = ['chapter-picker-menu'];
  if (compact) menuClasses.push('chapter-picker-menu-compact');
  if (right) menuClasses.push('chapter-picker-menu-right');

  return `
    <div class="chapter-picker" id="${id}-picker">
      <button type="button" id="${id}-btn" class="${btnClass}" aria-haspopup="listbox" aria-expanded="false">
        <span id="${id}-label">${escapeHtml(label)}</span>
        <span aria-hidden="true">&#9662;</span>
      </button>
      <div class="chapter-picker-backdrop" id="${id}-backdrop"></div>
      <div class="${menuClasses.join(' ')}" id="${id}-menu" role="listbox" aria-label="${escapeHtml(modalTitle)}">
        <div class="chapter-picker-menu-header">
          <strong>${escapeHtml(modalTitle)}</strong>
          <button type="button" id="${id}-close" class="mobile-drawer-close" style="display: inline-flex; width: 28px; height: 28px; font-size: 1.1rem;" aria-label="Close options">&times;</button>
        </div>
        <div class="chapter-picker-options" id="${id}-options"></div>
      </div>
    </div>
  `;
}

function renderThemedPickerOptions(pickerId, { selectedValue, labelText, items, onSelect }) {
  bindThemedPicker(pickerId);
  const labelEl = document.getElementById(`${pickerId}-label`);
  const optionsEl = document.getElementById(`${pickerId}-options`);
  if (labelEl) labelEl.textContent = labelText;
  if (!optionsEl) return;

  optionsEl.innerHTML = items.map(item => `
    <button type="button" class="chapter-picker-option ${selectedValue === item.value ? 'active' : ''}" data-picker-val="${escapeHtml(item.value)}" role="option">
      <span class="chapter-opt-main">${item.code ? `<span class="chapter-opt-code">${escapeHtml(item.code)}</span>` : ''}${escapeHtml(item.label)}</span>
      ${item.count !== undefined && item.count !== null ? `<span class="chapter-opt-count">${escapeHtml(String(item.count))}</span>` : ''}
    </button>
  `).join('');

  optionsEl.querySelectorAll('.chapter-picker-option').forEach(opt => {
    opt.addEventListener('click', () => {
      const val = opt.getAttribute('data-picker-val');
      closePickerById(pickerId);
      if (onSelect) onSelect(val);
    });
  });
}

function closeChapterPickerByPrefix(prefix) {
  closePickerById(`${prefix}-chapter`);
}

function closeAllChapterPickers(exceptPrefix = null) {
  closeAllPickers(exceptPrefix ? `${exceptPrefix}-chapter` : null);
}

function bindChapterPicker(prefix) {
  bindThemedPicker(`${prefix}-chapter`);
}

function renderChapterPickerOptions(prefix, { selectedId, includeAll = true, countsByChapter = null, totalCount = null, onSelect }) {
  if (chaptersData.length === 0) return;

  const getCount = (id) => {
    if (countsByChapter) return countsByChapter[id] || 0;
    return sectionsData.filter(s => s.chapterId === id).length;
  };
  const allCount = totalCount !== null ? totalCount : sectionsData.length;

  const items = [];
  if (includeAll) {
    items.push({ value: 'all', code: 'ALL', label: 'All Chapters', count: allCount });
  }
  chaptersData.forEach(c => {
    const count = getCount(c.id);
    if (countsByChapter && count === 0) return;
    const parts = splitChapterTitle(c.title);
    items.push({ value: c.id, code: parts.code, label: parts.name, count });
  });

  renderThemedPickerOptions(`${prefix}-chapter`, {
    selectedValue: selectedId,
    labelText: getChapterLabelText(selectedId),
    items,
    onSelect: (nextId) => {
      if (onSelect) onSelect(nextId || (includeAll ? 'all' : chaptersData[0]?.id));
    }
  });
}

function updateReaderChapterLabel() {
  const labelEl = document.getElementById('reader-chapter-label');
  if (labelEl) labelEl.textContent = getChapterLabelText(state.readerChapterFilter);
}

function renderBookmarksPopover() {
  const countBadge = document.getElementById('bookmarks-count-badge');
  const mobileBadge = document.getElementById('mobile-bookmarks-count-badge');
  const listEl = document.getElementById('bookmarks-popover-list');
  if (countBadge) countBadge.textContent = state.bookmarks.length;
  if (mobileBadge) mobileBadge.textContent = state.bookmarks.length;
  if (!listEl) return;

  if (state.bookmarks.length === 0) {
    listEl.innerHTML = `<div style="padding: 18px 12px; text-align: center; font-size: 0.82rem; color: var(--text-muted);">No saved sections yet. Click the bookmark button while reading any section to pin it here.</div>`;
    return;
  }

  listEl.innerHTML = '';
  state.bookmarks.forEach(secId => {
    const sec = sectionsData.find(s => s.id === secId);
    if (!sec) return;
    const row = document.createElement('div');
    row.className = 'bookmark-item-row';
    row.innerHTML = `
      <div class="bookmark-item-info">
        <strong>Section ${sec.number}</strong>
        <span>${escapeHtml(sec.title)}</span>
      </div>
      <button class="bookmark-remove-btn" title="Remove bookmark" aria-label="Remove bookmark">&times;</button>
    `;
    row.querySelector('.bookmark-item-info').addEventListener('click', () => {
      document.getElementById('bookmarks-popover').style.display = 'none';
      navigateToReaderSection(sec.id);
    });
    row.querySelector('.bookmark-remove-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      toggleBookmark(sec.id);
      if (state.activeTab === 'reader') renderActiveSectionContent();
      if (state.activeTab === 'explorer') renderExplorerDetail();
    });
    listEl.appendChild(row);
  });
}

function showToast(message) {
  const toast = document.getElementById('app-toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove('show');
  }, 2200);
}

function updateDbStatusIndicator(isCustom, isFallback = false) {
  const dot = document.getElementById('db-status-dot');
  const text = document.getElementById('db-status-text');
  const resetBtn = document.getElementById('db-reset-btn');
  if (!dot || !text || !resetBtn) return;

  if (isCustom) {
    dot.className = 'status-dot status-custom';
    text.textContent = 'Using custom user-uploaded database (stored in browser)';
    resetBtn.style.display = 'inline-block';
  } else {
    dot.className = 'status-dot status-active';
    text.textContent = isFallback ? 'Using offline fallback' : 'Using default system database (structure.json)';
    resetBtn.style.display = 'none';
  }
}

// ==========================================
// THEME MANAGEMENT
// ==========================================

function initTheme() {
  const savedTheme = localStorage.getItem('goa-tracker-theme-v3');
  if (savedTheme === 'light' || savedTheme === 'dark') {
    state.theme = savedTheme;
  }
  applyTheme();
}

function getThemeIconMarkup(isLight) {
  if (isLight) {
    return `<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>`;
  }
  return `<circle cx="12" cy="12" r="5"></circle>
    <line x1="12" y1="1" x2="12" y2="3"></line>
    <line x1="12" y1="21" x2="12" y2="23"></line>
    <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line>
    <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line>
    <line x1="1" y1="12" x2="3" y2="12"></line>
    <line x1="21" y1="12" x2="23" y2="12"></line>
    <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line>
    <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>`;
}

function applyTheme() {
  const body = document.body;
  const isLight = state.theme === 'light';
  const nextLabel = isLight ? 'Switch to Dark Mode' : 'Switch to Light Mode';

  if (isLight) {
    body.classList.remove('dark-theme');
    body.classList.add('light-theme');
  } else {
    body.classList.remove('light-theme');
    body.classList.add('dark-theme');
  }

  ['theme-icon', 'mobile-theme-icon'].forEach(id => {
    const svg = document.getElementById(id);
    if (svg) svg.innerHTML = getThemeIconMarkup(isLight);
  });

  ['theme-toggle-btn', 'mobile-theme-btn'].forEach(id => {
    const btn = document.getElementById(id);
    if (btn) {
      btn.setAttribute('aria-label', nextLabel);
      btn.setAttribute('title', nextLabel);
    }
  });

  localStorage.setItem('goa-tracker-theme-v3', state.theme);
}

function toggleTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  applyTheme();
}

// ==========================================
// NAVIGATION & TAB SWITCHING
// ==========================================

function closeMobileNavDrawer() {
  const drawer = document.getElementById('mobile-nav-drawer');
  const backdrop = document.getElementById('mobile-nav-backdrop');
  const toggleBtn = document.getElementById('mobile-menu-toggle-btn');
  if (drawer) drawer.classList.remove('open');
  if (backdrop) backdrop.classList.remove('open');
  if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'false');
}

function closeMobileDrawers() {
  const readerWrapper = document.getElementById('reader-nav-wrapper');
  const explorerToc = document.getElementById('explorer-toc-panel');
  if (readerWrapper) readerWrapper.classList.remove('drawer-open');
  if (explorerToc) explorerToc.classList.remove('drawer-open');
  closeAllChapterPickers();
  closeMobileNavDrawer();
}

function switchTab(tabId) {
  state.activeTab = tabId;
  closeMobileDrawers();

  document.querySelectorAll('.nav-btn, .mobile-nav-item').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-tab') === tabId);
  });

  document.querySelectorAll('.tab-pane').forEach(pane => {
    pane.classList.toggle('active', pane.id === `tab-${tabId}`);
  });

  renderView(tabId);
}

function navigateToSection(sectionId) {
  const section = sectionsData.find(s => s.id === sectionId);
  if (!section) return;

  state.selectedChapterId = section.chapterId;
  state.selectedSectionId = sectionId;
  state.explorerDiffMode = false;

  if (section.amendedYears && section.amendedYears.length > 0) {
    state.explorerBaseVersion = '1994';
    state.explorerTargetVersion = 'Latest';

    state.compareSectionId = sectionId;
    state.compareVersionA = '1994';
    state.compareVersionB = 'Latest';
  }

  switchTab('explorer');
}

function navigateToReaderSection(sectionId) {
  const section = sectionsData.find(s => s.id === sectionId);
  if (!section) return;

  if (state.readerSearchQuery) {
    state.readerSearchQuery = '';
    const rSearchInput = document.getElementById('reader-search-input');
    if (rSearchInput) rSearchInput.value = '';
  }

  if ((state.readerTierFilter === 'vp' && section.tier === 'Zilla Panchayat') ||
      (state.readerTierFilter === 'zp' && section.tier === 'Village Panchayat')) {
    state.readerTierFilter = 'all';
    document.querySelectorAll('.tier-text-link').forEach(el => {
      el.classList.remove('active');
      el.setAttribute('aria-pressed', 'false');
    });
  }

  state.readerChapterFilter = section.chapterId;
  state.readerActiveSecId = sectionId;
  updateReaderChapterLabel();
  switchTab('reader');
}

function navigateToCompareSection(sectionId) {
  state.compareSectionId = sectionId;
  const section = sectionsData.find(s => s.id === sectionId);
  if (section && section.amendedYears && section.amendedYears.length > 0) {
    state.compareVersionA = '1994';
    state.compareVersionB = 'Latest';
  }
  updateCompareVersionSelectors();
  switchTab('compare');
}

// ==========================================
// EVENT LISTENERS
// ==========================================

function setupEventListeners() {
  // Brand Logo -> Dashboard
  const brandTrigger = document.getElementById('brand-home-trigger');
  if (brandTrigger) {
    brandTrigger.addEventListener('click', () => switchTab('dashboard'));
    brandTrigger.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        switchTab('dashboard');
      }
    });
  }

  // Theme Toggle (Sidebar + Header mobile button)
  document.getElementById('theme-toggle-btn').addEventListener('click', toggleTheme);
  const headerThemeBtn = document.getElementById('header-theme-btn');
  if (headerThemeBtn) {
    headerThemeBtn.addEventListener('click', toggleTheme);
  }

  // Expandable Unified Header Search Bar (Desktop & Mobile)
  const searchToggleBtn = document.getElementById('header-search-toggle-btn');
  const headerSearchBar = document.getElementById('header-search-bar');
  const headerSearchCloseBtn = document.getElementById('header-search-close-btn');
  const globalSearchInputEl = document.getElementById('global-search-input');

  const setHeaderSearchOpen = (open) => {
    if (!headerSearchBar) return;
    headerSearchBar.style.display = open ? 'block' : 'none';
    if (searchToggleBtn) searchToggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open && globalSearchInputEl) {
      globalSearchInputEl.focus();
    }
  };

  if (searchToggleBtn && headerSearchBar) {
    searchToggleBtn.addEventListener('click', () => {
      const isOpen = headerSearchBar.style.display === 'block';
      setHeaderSearchOpen(!isOpen);
    });
  }
  if (headerSearchCloseBtn) {
    headerSearchCloseBtn.addEventListener('click', () => setHeaderSearchOpen(false));
  }

  // Mobile Drawer Toggles (Reader & Explorer)
  const readerMobileIdxBtn = document.getElementById('reader-mobile-index-btn');
  const readerNavCloseBtn = document.getElementById('reader-nav-close-btn');
  const readerNavWrapper = document.getElementById('reader-nav-wrapper');
  if (readerMobileIdxBtn && readerNavWrapper) {
    readerMobileIdxBtn.addEventListener('click', () => readerNavWrapper.classList.add('drawer-open'));
  }
  if (readerNavCloseBtn && readerNavWrapper) {
    readerNavCloseBtn.addEventListener('click', () => readerNavWrapper.classList.remove('drawer-open'));
  }

  const explorerMobileTocBtn = document.getElementById('explorer-mobile-toc-btn');
  const explorerTocCloseBtn = document.getElementById('explorer-toc-close-btn');
  const explorerTocPanel = document.getElementById('explorer-toc-panel');
  if (explorerMobileTocBtn && explorerTocPanel) {
    explorerMobileTocBtn.addEventListener('click', () => explorerTocPanel.classList.add('drawer-open'));
  }
  if (explorerTocCloseBtn && explorerTocPanel) {
    explorerTocCloseBtn.addEventListener('click', () => explorerTocPanel.classList.remove('drawer-open'));
  }

  // Bookmarks Popover & Mobile Hamburger Menu
  const bmToggle = document.getElementById('bookmarks-toggle-btn');
  const mobileBmBtn = document.getElementById('mobile-bookmarks-btn');
  const bmCloseBtn = document.getElementById('bookmarks-close-btn');
  const bmPopover = document.getElementById('bookmarks-popover');
  const bmClearAll = document.getElementById('bookmarks-clear-all');

  const toggleBmPopover = (e) => {
    e.stopPropagation();
    closeMobileNavDrawer();
    if (!bmPopover) return;
    const visible = bmPopover.style.display === 'block';
    bmPopover.style.display = visible ? 'none' : 'block';
  };

  if (bmToggle) bmToggle.addEventListener('click', toggleBmPopover);
  if (mobileBmBtn) mobileBmBtn.addEventListener('click', toggleBmPopover);
  if (bmCloseBtn && bmPopover) bmCloseBtn.addEventListener('click', () => { bmPopover.style.display = 'none'; });

  if (bmPopover) {
    document.addEventListener('click', (e) => {
      const clickedTrigger = (bmToggle && bmToggle.contains(e.target)) || (mobileBmBtn && mobileBmBtn.contains(e.target));
      if (!bmPopover.contains(e.target) && !clickedTrigger) {
        bmPopover.style.display = 'none';
      }
    });
  }
  if (bmClearAll) {
    bmClearAll.addEventListener('click', () => {
      state.bookmarks = [];
      localStorage.setItem('goa-tracker-bookmarks', '[]');
      renderBookmarksPopover();
      if (state.activeTab === 'reader') renderActiveSectionContent();
      if (state.activeTab === 'explorer') renderExplorerDetail();
      showToast('All bookmarks cleared');
    });
  }

  // Mobile Hamburger Slide-Out Menu
  const mobileMenuBtn = document.getElementById('mobile-menu-toggle-btn');
  const mobileNavDrawer = document.getElementById('mobile-nav-drawer');
  const mobileNavBackdrop = document.getElementById('mobile-nav-backdrop');
  const mobileNavClose = document.getElementById('mobile-nav-close-btn');
  const mobileThemeBtn = document.getElementById('mobile-theme-btn');

  const openMobileNavDrawer = () => {
    if (mobileNavDrawer) mobileNavDrawer.classList.add('open');
    if (mobileNavBackdrop) mobileNavBackdrop.classList.add('open');
    if (mobileMenuBtn) mobileMenuBtn.setAttribute('aria-expanded', 'true');
  };

  if (mobileMenuBtn) mobileMenuBtn.addEventListener('click', openMobileNavDrawer);
  if (mobileNavClose) mobileNavClose.addEventListener('click', closeMobileNavDrawer);
  if (mobileNavBackdrop) mobileNavBackdrop.addEventListener('click', closeMobileNavDrawer);
  if (mobileThemeBtn) mobileThemeBtn.addEventListener('click', toggleTheme);

  // Tab Navigation (Desktop top tabs + Mobile drawer items)
  document.querySelectorAll('.nav-btn, .mobile-nav-item').forEach(btn => {
    btn.addEventListener('click', () => {
      switchTab(btn.getAttribute('data-tab'));
    });
  });

  initHomeCarousel();

  // Keyboard shortcuts: Ctrl+Alt+D for Admin DB, '/' to focus search, Left/Right in Reader
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.altKey && (e.code === 'KeyD' || e.keyCode === 68 || e.key.toLowerCase() === 'd')) {
      e.preventDefault();
      const dbContainer = document.getElementById('nav-db-container');
      if (dbContainer) {
        const isHidden = dbContainer.style.display === 'none';
        dbContainer.style.display = isHidden ? 'block' : 'none';
        if (isHidden) switchTab('database');
      }
      return;
    }

    const activeTag = document.activeElement ? document.activeElement.tagName.toLowerCase() : '';
    const isTyping = activeTag === 'input' || activeTag === 'textarea' || activeTag === 'select';

    if (!isTyping && e.key === '/') {
      e.preventDefault();
      setHeaderSearchOpen(true);
      return;
    }

    if (e.key === 'Escape' && headerSearchBar && headerSearchBar.style.display === 'block') {
      setHeaderSearchOpen(false);
      return;
    }

    if (!isTyping && state.activeTab === 'reader') {
      if (e.key === 'ArrowRight') {
        stepReaderSection(1);
      } else if (e.key === 'ArrowLeft') {
        stepReaderSection(-1);
      }
    }
  });

  // Global Search Input
  const searchInput = document.getElementById('global-search-input');
  const searchClear = document.getElementById('search-clear-btn');
  const searchKbdHint = document.getElementById('search-kbd-hint');

  searchInput.addEventListener('input', (e) => {
    state.globalSearchQuery = e.target.value.toLowerCase().trim();
    const hasVal = state.globalSearchQuery.length > 0;
    searchClear.style.display = hasVal ? 'block' : 'none';
    if (searchKbdHint) searchKbdHint.style.display = hasVal ? 'none' : 'inline-block';

    if (state.activeTab === 'explorer') {
      renderExplorerTOC();
    } else if (state.activeTab === 'reader') {
      state.readerSearchQuery = state.globalSearchQuery;
      const rSearch = document.getElementById('reader-search-input');
      if (rSearch) rSearch.value = e.target.value;
      renderFullActReader();
    } else if (state.activeTab === 'search') {
      renderSearchResults();
    } else if (state.globalSearchQuery.length >= 3) {
      switchTab('search');
    }
  });

  searchInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      state.globalSearchQuery = searchInput.value.toLowerCase().trim();
      if (state.globalSearchQuery.length > 0) {
        switchTab('search');
      }
    }
  });

  searchClear.addEventListener('click', () => {
    searchInput.value = '';
    state.globalSearchQuery = '';
    searchClear.style.display = 'none';
    if (searchKbdHint) searchKbdHint.style.display = 'inline-block';
    if (state.activeTab === 'search') {
      switchTab('dashboard');
    } else {
      renderView(state.activeTab);
    }
  });

  // Reader Toolbar Filters & Controls
  const rSearch = document.getElementById('reader-search-input');
  rSearch.addEventListener('input', (e) => {
    state.readerSearchQuery = e.target.value.toLowerCase().trim();
    renderFullActReader();
  });

  // Custom Chapter Pickers across all views
  ['reader', 'explorer', 'compare', 'search'].forEach(bindChapterPicker);
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.chapter-picker')) {
      closeAllChapterPickers();
    }
  });

  document.querySelectorAll('.tier-text-link').forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const tier = link.getAttribute('data-tier');
      state.readerTierFilter = state.readerTierFilter === tier ? 'all' : tier;
      document.querySelectorAll('.tier-text-link').forEach(el => {
        const isActive = el.getAttribute('data-tier') === state.readerTierFilter;
        el.classList.toggle('active', isActive);
        el.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      });
      renderFullActReader();
    });
  });

  // Site-Level Typography Controls (Desktop Header + Mobile Drawer)
  ['site-font-dec', 'mobile-font-dec'].forEach(id => {
    const btn = document.getElementById(id);
    if (btn) btn.addEventListener('click', () => stepSiteFontSize(-1));
  });
  ['site-font-inc', 'mobile-font-inc'].forEach(id => {
    const btn = document.getElementById(id);
    if (btn) btn.addEventListener('click', () => stepSiteFontSize(1));
  });

  // Bind custom themed pickers across Compare controls
  ['compare-section', 'compare-version-a', 'compare-version-b', 'compare-mode'].forEach(bindThemedPicker);

  // Delegated cross-reference navigation in Full Act and Act Explorer
  const readerContainer = document.getElementById('full-act-text-container');
  if (readerContainer) {
    readerContainer.addEventListener('click', (e) => {
      const refLink = e.target.closest('.section-ref-link');
      if (!refLink) return;
      e.preventDefault();
      const targetId = refLink.getAttribute('data-sec-id');
      if (targetId) navigateToReaderSection(targetId);
    });
  }

  const explorerPanel = document.getElementById('explorer-content-panel');
  if (explorerPanel) {
    explorerPanel.addEventListener('click', (e) => {
      const refLink = e.target.closest('.section-ref-link');
      if (!refLink) return;
      e.preventDefault();
      const targetId = refLink.getAttribute('data-sec-id');
      if (targetId) navigateToSection(targetId);
    });
  }

  // Database Export
  document.getElementById('db-export-btn').addEventListener('click', async () => {
    const btn = document.getElementById('db-export-btn');
    const originalText = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<strong>Compiling database...</strong>';

    try {
      await Promise.all(sectionsData.map(s => loadSectionDetails(s.id)));
      const dataToExport = { timeline: timelineData, chapters: chaptersData, sections: sectionsData };
      const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(dataToExport, null, 2));
      const downloadAnchor = document.createElement('a');
      downloadAnchor.setAttribute('href', dataStr);
      downloadAnchor.setAttribute('download', 'goa_panchayat_act_db.json');
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();
    } catch (e) {
      console.error('Failed to compile database for export:', e);
      alert('Error compiling database: ' + e.message);
    } finally {
      btn.disabled = false;
      btn.innerHTML = originalText;
    }
  });

  // Database Import
  const dropzone = document.getElementById('db-upload-dropzone');
  const fileInput = document.getElementById('db-file-input');

  dropzone.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) handleDatabaseUpload(file);
  });

  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    const file = e.dataTransfer.files[0];
    if (file) handleDatabaseUpload(file);
  });

  document.getElementById('db-reset-btn').addEventListener('click', () => {
    if (confirm('Are you sure you want to reset the database to default? Any custom uploaded files will be cleared.')) {
      localStorage.removeItem('goa-panchayat-db');
      window.location.reload();
    }
  });
}

function handleDatabaseUpload(file) {
  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      const db = JSON.parse(e.target.result);
      if (!db.timeline || !db.chapters || !db.sections) {
        throw new Error('Invalid database schema. Missing timeline, chapters, or sections.');
      }
      localStorage.setItem('goa-panchayat-db', JSON.stringify(db));
      localStorage.setItem('goa-panchayat-db-version', '1.2.0');
      alert('Database imported successfully! Reloading application...');
      window.location.reload();
    } catch (err) {
      alert('Failed to import database: ' + err.message);
    }
  };
  reader.readAsText(file);
}

// ==========================================
// VIEW RENDERING ORCHESTRATION
// ==========================================

function renderAll() {
  renderDashboard();
  renderFullActReader();
  renderExplorerTOC();
  renderExplorerDetail();
  renderTimeline();
  updateCompareVersionSelectors();
  renderCompareEngine();
}

function renderView(viewId) {
  switch (viewId) {
    case 'dashboard':
      renderDashboard();
      break;
    case 'reader':
      renderFullActReader();
      break;
    case 'explorer':
      renderExplorerTOC();
      renderExplorerDetail();
      break;
    case 'timeline':
      renderTimeline();
      break;
    case 'compare':
      updateCompareVersionSelectors();
      renderCompareEngine();
      break;
    case 'search':
      renderSearchResults();
      break;
  }
}

// ==========================================
// 1. HOME IMAGE CAROUSEL
// ==========================================

let carouselIndex = 0;
let carouselTimer = null;

function showCarouselSlide(idx) {
  const slides = document.querySelectorAll('#carousel-track .carousel-slide');
  const dots = document.querySelectorAll('#carousel-dots .carousel-dot');
  if (slides.length === 0) return;

  carouselIndex = (idx + slides.length) % slides.length;
  slides.forEach((slide, i) => slide.classList.toggle('active', i === carouselIndex));
  dots.forEach((dot, i) => dot.classList.toggle('active', i === carouselIndex));
}

function startCarouselAutoPlay() {
  stopCarouselAutoPlay();
  carouselTimer = setInterval(() => {
    if (state.activeTab === 'dashboard') {
      showCarouselSlide(carouselIndex + 1);
    }
  }, 5000);
}

function stopCarouselAutoPlay() {
  if (carouselTimer) {
    clearInterval(carouselTimer);
    carouselTimer = null;
  }
}

function initHomeCarousel() {
  const carousel = document.getElementById('home-carousel');
  if (!carousel) return;

  const prevBtn = document.getElementById('carousel-prev-btn');
  const nextBtn = document.getElementById('carousel-next-btn');
  const dots = document.querySelectorAll('#carousel-dots .carousel-dot');

  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      showCarouselSlide(carouselIndex - 1);
      startCarouselAutoPlay();
    });
  }
  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      showCarouselSlide(carouselIndex + 1);
      startCarouselAutoPlay();
    });
  }
  dots.forEach(dot => {
    dot.addEventListener('click', () => {
      const idx = parseInt(dot.getAttribute('data-slide'), 10) || 0;
      showCarouselSlide(idx);
      startCarouselAutoPlay();
    });
  });

  carousel.addEventListener('mouseenter', stopCarouselAutoPlay);
  carousel.addEventListener('mouseleave', startCarouselAutoPlay);

  let touchStartX = 0;
  carousel.addEventListener('touchstart', (e) => {
    touchStartX = e.changedTouches[0].screenX;
    stopCarouselAutoPlay();
  }, { passive: true });
  carousel.addEventListener('touchend', (e) => {
    const diff = e.changedTouches[0].screenX - touchStartX;
    if (Math.abs(diff) > 40) {
      showCarouselSlide(diff < 0 ? carouselIndex + 1 : carouselIndex - 1);
    }
    startCarouselAutoPlay();
  }, { passive: true });

  showCarouselSlide(0);
  startCarouselAutoPlay();
}

function renderDashboard() {
  showCarouselSlide(carouselIndex);
}

// ==========================================
// 2. FULL ACT READER VIEW
// ==========================================

function scrollContainerToItem(container, item) {
  if (!container || !item) return;
  const isHorizontal = container.scrollWidth > container.clientWidth && container.scrollHeight <= container.clientHeight + 4;
  if (isHorizontal) {
    const itemLeft = item.offsetLeft;
    const itemRight = itemLeft + item.offsetWidth;
    const viewLeft = container.scrollLeft;
    const viewRight = viewLeft + container.clientWidth;
    if (itemLeft < viewLeft) {
      container.scrollLeft = Math.max(0, itemLeft - 12);
    } else if (itemRight > viewRight) {
      container.scrollLeft = itemRight - container.clientWidth + 12;
    }
    return;
  }
  const itemTop = item.offsetTop;
  const itemBottom = itemTop + item.offsetHeight;
  const viewTop = container.scrollTop;
  const viewBottom = viewTop + container.clientHeight;
  if (itemTop < viewTop) {
    container.scrollTop = Math.max(0, itemTop - 10);
  } else if (itemBottom > viewBottom) {
    container.scrollTop = itemBottom - container.clientHeight + 10;
  }
}

function stepReaderSection(delta) {
  const list = state.readerMatchedList || [];
  if (list.length === 0) return;
  const idx = list.findIndex(s => s.id === state.readerActiveSecId);
  const nextIdx = idx === -1 ? 0 : idx + delta;
  if (nextIdx >= 0 && nextIdx < list.length) {
    state.readerActiveSecId = list[nextIdx].id;
    const navSidebar = document.getElementById('reader-nav-sidebar');
    if (navSidebar) {
      let activeItem = null;
      navSidebar.querySelectorAll('.reader-nav-item').forEach(el => {
        const isActive = el.getAttribute('data-nav-sec-id') === state.readerActiveSecId;
        el.classList.toggle('active', isActive);
        if (isActive) activeItem = el;
      });
      if (activeItem) scrollContainerToItem(navSidebar, activeItem);
    }
    renderActiveSectionContent();
  }
}

async function renderFullActReader() {
  const container = document.getElementById('full-act-text-container');
  if (!container) return;

  renderChapterPickerOptions('reader', {
    selectedId: state.readerChapterFilter,
    includeAll: true,
    onSelect: (id) => {
      state.readerChapterFilter = id;
      renderFullActReader();
    }
  });

  if (!searchIndexData) {
    container.innerHTML = `
      <div class="no-selection-placeholder">
        <div class="loading-spinner"></div>
        <p>Loading consolidated Act index...</p>
      </div>
    `;
    try {
      await ensureSearchIndexLoaded();
    } catch (e) {
      console.error('Failed to load search index:', e);
      container.innerHTML = `
        <div class="no-selection-placeholder">
          <p style="color: var(--del-color);">Error loading Act content. Please check your connection.</p>
        </div>
      `;
      return;
    }
  }

  const allMatchedSections = [];

  chaptersData.forEach(chapter => {
    if (state.readerChapterFilter !== 'all' && chapter.id !== state.readerChapterFilter) return;

    let chapterSections = sectionsData.filter(s => s.chapterId === chapter.id);

    chapterSections = chapterSections.filter(s => {
      if (state.readerTierFilter === 'vp' && s.tier === 'Zilla Panchayat') return false;
      if (state.readerTierFilter === 'zp' && s.tier === 'Village Panchayat') return false;
      return true;
    });

    if (state.readerSearchQuery.length > 0) {
      chapterSections = chapterSections.filter(s => {
        const titleMatch = s.title.toLowerCase().includes(state.readerSearchQuery);
        const numMatch = s.number.toLowerCase().includes(state.readerSearchQuery);
        const bodyText = (searchIndexData && searchIndexData[s.id]) || '';
        const textMatch = bodyText.toLowerCase().includes(state.readerSearchQuery);
        return titleMatch || numMatch || textMatch;
      });
    }

    chapterSections.forEach(sec => allMatchedSections.push(sec));
  });

  state.readerMatchedList = allMatchedSections;

  const countPill = document.getElementById('reader-match-count');
  if (countPill) countPill.textContent = allMatchedSections.length;

  const navSummary = document.getElementById('reader-nav-summary');
  if (navSummary) navSummary.textContent = `${allMatchedSections.length} shown`;

  if (!state.readerActiveSecId || !allMatchedSections.some(s => s.id === state.readerActiveSecId)) {
    state.readerActiveSecId = allMatchedSections[0]?.id || null;
  }

  const navSidebar = document.getElementById('reader-nav-sidebar');
  if (navSidebar) {
    navSidebar.innerHTML = '';
    if (allMatchedSections.length === 0) {
      navSidebar.innerHTML = `<div style="font-size: 0.8rem; color: var(--text-muted); text-align: center; padding: 24px 12px;">No matching sections found.</div>`;
    } else {
      allMatchedSections.forEach((sec) => {
        const isAmended = sec.amendedYears && sec.amendedYears.length > 0;
        const item = document.createElement('button');
        item.className = 'reader-nav-item';
        if (sec.id === state.readerActiveSecId) item.classList.add('active');
        item.setAttribute('data-nav-sec-id', sec.id);
        item.innerHTML = `
          <div class="reader-nav-item-top">
            <strong>Sec ${sec.number}</strong>
            ${isAmended ? '<span class="nav-amended-dot" title="Amended section"></span>' : ''}
          </div>
          <span>${escapeHtml(sec.title)}</span>
        `;
        item.addEventListener('click', () => {
          state.readerActiveSecId = sec.id;
          navSidebar.querySelectorAll('.reader-nav-item').forEach(i => i.classList.remove('active'));
          item.classList.add('active');
          closeMobileDrawers();
          renderActiveSectionContent();
        });
        navSidebar.appendChild(item);
      });
    }
  }

  renderActiveSectionContent();
}

function renderActiveSectionContent() {
  const container = document.getElementById('full-act-text-container');
  if (!container) return;

  const activeSec = sectionsData.find(s => s.id === state.readerActiveSecId);
  if (!activeSec) {
    container.innerHTML = `
      <div class="no-selection-placeholder">
        <svg viewBox="0 0 24 24" width="44" height="44"><path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-5 14H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z"/></svg>
        <p>No section matches the active filters. Try clearing your search or enabling additional tiers.</p>
      </div>
    `;
    return;
  }

  const chapter = chaptersData.find(c => c.id === activeSec.chapterId);
  const chapterTitle = chapter ? chapter.title : '';
  const hasAmendments = activeSec.amendedYears && activeSec.amendedYears.length > 0;
  const tierClass = activeSec.tier === 'General' ? 'general' : (activeSec.tier === 'Village Panchayat' ? 'vp' : 'zp');
  const isBookmarked = state.bookmarks.includes(activeSec.id);

  const rawText = (searchIndexData && searchIndexData[activeSec.id]) || '';
  const bodyHtml = formatLegalText(rawText, activeSec.id);

  const list = state.readerMatchedList || [];
  const currentIndex = list.findIndex(s => s.id === activeSec.id);
  const prevSec = currentIndex > 0 ? list[currentIndex - 1] : null;
  const nextSec = currentIndex >= 0 && currentIndex < list.length - 1 ? list[currentIndex + 1] : null;

  let ctaHtml = '';
  if (hasAmendments) {
    const lastYear = activeSec.amendedYears[activeSec.amendedYears.length - 1];
    ctaHtml = `<button class="cta-amended-badge" data-sec-id="${activeSec.id}">Amended (${lastYear}) &bull; Compare Diff</button>`;
  }

  container.innerHTML = `
    <div class="reader-article-inner">
      <div class="reader-chapter-eyebrow">${escapeHtml(chapterTitle)}</div>

      <div class="reader-section-header">
        <h3 class="reader-section-title"><strong>Section ${escapeHtml(activeSec.number)}</strong>${escapeHtml(activeSec.title)}</h3>
        <div class="reader-section-meta">
          <span class="badge badge-tier-${tierClass}">${escapeHtml(activeSec.tier)}</span>
          ${ctaHtml}
          <button type="button" class="section-action-btn ${isBookmarked ? 'bookmarked' : ''}" id="reader-bookmark-btn" title="${isBookmarked ? 'Remove Bookmark' : 'Bookmark Section'}">
            <svg viewBox="0 0 24 24" width="14" height="14"><path d="M17 3H7c-1.1 0-2 .9-2 2v16l7-3 7 3V5c0-1.1-.9-2-2-2z"/></svg>
            <span>${isBookmarked ? 'Saved' : 'Save'}</span>
          </button>
          <button type="button" class="section-action-btn" id="reader-copy-btn" title="Copy section text">
            <svg viewBox="0 0 24 24" width="14" height="14"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>
            <span>Copy</span>
          </button>
        </div>
      </div>

      <div class="reader-section-body">${bodyHtml}</div>

      ${(prevSec || nextSec) ? `
        <div class="reader-pager-bar">
          ${prevSec ? `
            <button type="button" class="pager-btn" id="reader-prev-btn">
              <span>&larr; Sec ${escapeHtml(prevSec.number)}: ${escapeHtml(prevSec.title)}</span>
            </button>
          ` : '<span class="pager-spacer" aria-hidden="true"></span>'}
          ${nextSec ? `
            <button type="button" class="pager-btn" id="reader-next-btn">
              <span>Sec ${escapeHtml(nextSec.number)}: ${escapeHtml(nextSec.title)} &rarr;</span>
            </button>
          ` : '<span class="pager-spacer" aria-hidden="true"></span>'}
        </div>
      ` : ''}
    </div>
  `;

  container.scrollTop = 0;

  if (state.readerSearchQuery.length >= 3) {
    highlightSearchQueryInElement(container.querySelector('.reader-section-body'), state.readerSearchQuery);
  }

  const ctaBtn = container.querySelector('.cta-amended-badge');
  if (ctaBtn) {
    ctaBtn.addEventListener('click', () => navigateToCompareSection(activeSec.id));
  }

  const bmBtn = document.getElementById('reader-bookmark-btn');
  if (bmBtn) {
    bmBtn.addEventListener('click', () => {
      toggleBookmark(activeSec.id);
      renderActiveSectionContent();
    });
  }

  const copyBtn = document.getElementById('reader-copy-btn');
  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(`Section ${activeSec.number}: ${activeSec.title}\n\n${rawText}`);
        showToast(`Copied Section ${activeSec.number} to clipboard`);
      } catch {
        showToast('Clipboard copy unavailable');
      }
    });
  }

  const prevBtn = document.getElementById('reader-prev-btn');
  const nextBtn = document.getElementById('reader-next-btn');
  if (prevBtn && prevSec) prevBtn.addEventListener('click', () => stepReaderSection(-1));
  if (nextBtn && nextSec) nextBtn.addEventListener('click', () => stepReaderSection(1));
}

// ==========================================
// 3. ACT EXPLORER VIEW
// ==========================================

function renderExplorerTOC() {
  const tocList = document.getElementById('explorer-toc-list');
  if (!tocList) return;

  renderChapterPickerOptions('explorer', {
    selectedId: state.selectedChapterId,
    includeAll: false,
    onSelect: (id) => {
      state.selectedChapterId = id;
      state.selectedSectionId = null;
      renderExplorerTOC();
      renderExplorerDetail();
    }
  });

  tocList.innerHTML = '';

  let chapterSections = sectionsData.filter(s => s.chapterId === state.selectedChapterId);

  if (state.globalSearchQuery.length > 0) {
    chapterSections = sectionsData.filter(s => {
      const titleMatch = s.title.toLowerCase().includes(state.globalSearchQuery);
      const numMatch = s.number.toLowerCase().includes(state.globalSearchQuery);
      let textMatch = false;
      if (searchIndexData) {
        const latestText = searchIndexData[s.id] || '';
        textMatch = latestText.toLowerCase().includes(state.globalSearchQuery);
      }
      return titleMatch || numMatch || textMatch;
    });
  }

  if (chapterSections.length === 0) {
    tocList.innerHTML = `
      <div class="no-selection-placeholder" style="padding: 24px; font-size: 0.85rem;">
        <p>No matching sections found.</p>
      </div>
    `;
    return;
  }

  if (!state.selectedSectionId || !chapterSections.some(s => s.id === state.selectedSectionId)) {
    state.selectedSectionId = chapterSections[0].id;
  }

  chapterSections.forEach(sec => {
    const isAmended = sec.amendedYears && sec.amendedYears.length > 0;
    const secBtn = document.createElement('button');
    secBtn.className = `toc-sec-btn ${state.selectedSectionId === sec.id ? 'active' : ''}`;
    secBtn.innerHTML = `
      <div class="toc-sec-btn-top">
        <strong>Section ${escapeHtml(sec.number)}</strong>
        ${isAmended ? '<span class="nav-amended-dot" title="Amended section"></span>' : ''}
      </div>
      <span>${escapeHtml(sec.title)}</span>
    `;

    secBtn.addEventListener('click', () => {
      state.selectedSectionId = sec.id;
      closeMobileDrawers();
      renderExplorerDetail();
      tocList.querySelectorAll('.toc-sec-btn').forEach(btn => btn.classList.remove('active'));
      secBtn.classList.add('active');
    });

    tocList.appendChild(secBtn);
    if (state.selectedSectionId === sec.id) {
      setTimeout(() => scrollContainerToItem(tocList, secBtn), 0);
    }
  });
}

async function renderExplorerDetail() {
  const panel = document.getElementById('explorer-content-panel');
  if (!panel) return;

  if (!state.selectedSectionId) {
    panel.innerHTML = `
      <div class="no-selection-placeholder">
        <svg viewBox="0 0 24 24" width="48" height="48"><path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-5 14H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z"/></svg>
        <p>Select a section from the Chapter Table of Contents to inspect its text and amendment history.</p>
      </div>
    `;
    return;
  }

  panel.innerHTML = `
    <div class="no-selection-placeholder">
      <div class="loading-spinner"></div>
      <p>Loading section text...</p>
    </div>
  `;

  const section = await loadSectionDetails(state.selectedSectionId);
  if (!section || !section.versions) {
    panel.innerHTML = `
      <div class="no-selection-placeholder">
        <p style="color: var(--del-color);">Error loading section text. Please check your connection.</p>
      </div>
    `;
    return;
  }

  const hasAmendments = section.amendedYears && section.amendedYears.length > 0;
  const tierClass = section.tier === 'General' ? 'general' : (section.tier === 'Village Panchayat' ? 'vp' : 'zp');
  const isBookmarked = state.bookmarks.includes(section.id);

  const availableVersions = Object.keys(section.versions || {});
  availableVersions.sort((a, b) => {
    if (a === 'Latest') return 1;
    if (b === 'Latest') return -1;
    return parseInt(a, 10) - parseInt(b, 10);
  });

  if (availableVersions.length === 0) {
    panel.innerHTML = `
      <div class="section-view-header">
        <h2><strong>Section ${escapeHtml(section.number)}</strong>${escapeHtml(section.title)}</h2>
        <div class="section-meta-row">
          <span class="badge badge-tier-${tierClass}">${escapeHtml(section.tier)}</span>
          <span class="badge badge-outline">Unamended (Original Form)</span>
        </div>
      </div>
      <div class="no-selection-placeholder">
        <p>No content has been compiled for Section ${escapeHtml(section.number)} yet.</p>
      </div>
    `;
    return;
  }

  if (!availableVersions.includes(state.explorerTargetVersion)) {
    state.explorerTargetVersion = availableVersions.includes('Latest') ? 'Latest' : availableVersions[availableVersions.length - 1];
  }
  if (!availableVersions.includes(state.explorerBaseVersion) || (state.explorerDiffMode && hasAmendments && state.explorerBaseVersion === state.explorerTargetVersion)) {
    state.explorerBaseVersion = state.explorerDiffMode ? availableVersions[0] : (availableVersions.includes('Latest') ? 'Latest' : availableVersions[availableVersions.length - 1]);
  }

  panel.innerHTML = `
    <div class="section-view-header">
      <div class="section-view-header-top">
        <h2><strong>Section ${escapeHtml(section.number)}</strong>${escapeHtml(section.title)}</h2>
        <button type="button" class="section-action-btn ${isBookmarked ? 'bookmarked' : ''}" id="explorer-bookmark-btn">
          <svg viewBox="0 0 24 24" width="14" height="14"><path d="M17 3H7c-1.1 0-2 .9-2 2v16l7-3 7 3V5c0-1.1-.9-2-2-2z"/></svg>
          <span>${isBookmarked ? 'Saved' : 'Save'}</span>
        </button>
      </div>
      <div class="section-meta-row">
        <span class="badge badge-tier-${tierClass}">${escapeHtml(section.tier)}</span>
        ${hasAmendments
          ? `<span class="badge badge-success">Amended (${section.amendedYears.join(', ')})</span>`
          : `<span class="badge badge-outline">Unamended (Original Form)</span>`}
      </div>
    </div>

    <div class="version-selector-bar">
      <div class="version-selectors">
        <div class="version-select-box">
          <label>View Version:</label>
          ${buildThemedPickerHtml({
            id: 'explorer-base',
            label: `Version ${state.explorerBaseVersion}`,
            compact: true,
            modalTitle: 'View Version'
          })}
        </div>

        ${hasAmendments ? `
          <div class="version-select-box" id="explorer-target-v-box" style="display: ${state.explorerDiffMode ? 'flex' : 'none'};">
            <label>Compare With:</label>
            ${buildThemedPickerHtml({
              id: 'explorer-target',
              label: `Version ${state.explorerTargetVersion}`,
              compact: true,
              modalTitle: 'Compare With Version'
            })}
          </div>
        ` : ''}
      </div>

      ${hasAmendments ? `
        <div class="toggle-switch-wrapper">
          <span>Show Changes (Diff)</span>
          <label class="switch">
            <input type="checkbox" id="explorer-diff-toggle" ${state.explorerDiffMode ? 'checked' : ''}>
            <span class="slider"></span>
          </label>
        </div>
      ` : ''}
    </div>

    <div class="text-display-pane ${state.explorerDiffMode ? 'mono' : ''}" id="explorer-text-workspace"></div>

    ${hasAmendments ? `
      <div class="section-history-box">
        <h3>Amendment History</h3>
        <div class="history-timeline-cards">
          ${section.history.map(hist => `
            <div class="history-card">
              <div class="history-card-header">
                <h4>${escapeHtml(hist.act)}</h4>
                <span>Year: ${escapeHtml(String(hist.year))}</span>
              </div>
              <p>${escapeHtml(hist.details)}</p>
            </div>
          `).join('')}
        </div>
      </div>
    ` : ''}
  `;

  const textPane = document.getElementById('explorer-text-workspace');

  if (state.explorerDiffMode && hasAmendments) {
    const textBase = section.versions[state.explorerBaseVersion] || '';
    const textTarget = section.versions[state.explorerTargetVersion] || '';
    const diff = diffLines(textBase, textTarget);

    let diffHtml = '';
    diff.forEach(item => {
      if (item.type === 'delete') {
        diffHtml += `<span class="del">- ${escapeHtml(item.text)}</span>\n`;
      } else if (item.type === 'insert') {
        diffHtml += `<span class="ins">+ ${escapeHtml(item.text)}</span>\n`;
      } else {
        diffHtml += `  ${escapeHtml(item.text)}\n`;
      }
    });
    textPane.style.whiteSpace = 'pre-wrap';
    textPane.innerHTML = diffHtml;
  } else {
    const normalText = section.versions[state.explorerBaseVersion] || '';
    textPane.style.whiteSpace = 'normal';
    textPane.innerHTML = formatLegalText(normalText, section.id);
    const query = state.globalSearchQuery.trim();
    if (query.length >= 3) {
      highlightSearchQueryInElement(textPane, query);
    }
  }

  const expBmBtn = document.getElementById('explorer-bookmark-btn');
  if (expBmBtn) {
    expBmBtn.addEventListener('click', () => {
      toggleBookmark(section.id);
      renderExplorerDetail();
    });
  }

  const versionItems = availableVersions.map(v => ({ value: v, label: `Version ${v}` }));

  renderThemedPickerOptions('explorer-base', {
    selectedValue: state.explorerBaseVersion,
    labelText: `Version ${state.explorerBaseVersion}`,
    items: versionItems,
    onSelect: (val) => {
      state.explorerBaseVersion = val;
      renderExplorerDetail();
    }
  });

  if (hasAmendments) {
    renderThemedPickerOptions('explorer-target', {
      selectedValue: state.explorerTargetVersion,
      labelText: `Version ${state.explorerTargetVersion}`,
      items: versionItems,
      onSelect: (val) => {
        state.explorerTargetVersion = val;
        renderExplorerDetail();
      }
    });

    document.getElementById('explorer-diff-toggle').addEventListener('change', (e) => {
      state.explorerDiffMode = e.target.checked;
      if (state.explorerDiffMode) {
        state.explorerBaseVersion = availableVersions[0];
        state.explorerTargetVersion = availableVersions.includes('Latest') ? 'Latest' : availableVersions[availableVersions.length - 1];
      }
      renderExplorerDetail();
    });
  }
}

// ==========================================
// 4. AMENDMENT TIMELINE VIEW
// ==========================================

function renderTimeline() {
  const track = document.getElementById('timeline-navigation-track');
  const panel = document.getElementById('timeline-detail-panel');
  if (!track || !panel) return;

  track.innerHTML = '';

  timelineData.forEach((act, idx) => {
    const isActive = state.selectedTimelineIndex === idx;
    const navItem = document.createElement('button');
    navItem.className = `timeline-nav-item ${isActive ? 'active' : ''}`;
    navItem.innerHTML = `
      <span class="timeline-nav-year">${act.year}</span>
      <span class="timeline-nav-act">${escapeHtml(act.actNumber)}</span>
    `;
    navItem.addEventListener('click', () => {
      state.selectedTimelineIndex = idx;
      renderTimeline();
    });
    track.appendChild(navItem);
    if (isActive) {
      setTimeout(() => scrollContainerToItem(track, navItem), 0);
    }
  });

  const activeAct = timelineData[state.selectedTimelineIndex];
  if (!activeAct) return;

  const amendedSecs = sectionsData.filter(s =>
    (s.amendedYears && s.amendedYears.includes(activeAct.year)) ||
    (activeAct.year === 1994 && (!s.insertedYear || s.insertedYear <= 1994))
  );

  const timelineCounts = {};
  amendedSecs.forEach(s => {
    timelineCounts[s.chapterId] = (timelineCounts[s.chapterId] || 0) + 1;
  });

  if (state.timelineChapterFilter !== 'all' && !timelineCounts[state.timelineChapterFilter]) {
    state.timelineChapterFilter = 'all';
  }

  const visibleImpactedSecs = state.timelineChapterFilter === 'all'
    ? amendedSecs
    : amendedSecs.filter(s => s.chapterId === state.timelineChapterFilter);

  panel.innerHTML = `
    <div class="timeline-content-header">
      <h2>${escapeHtml(activeAct.title)}</h2>
      <p>Gazette Date: <strong>${escapeHtml(activeAct.date)}</strong> &bull; <strong>${escapeHtml(activeAct.actNumber)}</strong></p>
    </div>

    <div class="timeline-content-body">
      <h3>Legislative Context</h3>
      <p>${escapeHtml(activeAct.description)}</p>

      <div class="timeline-changes-list">
        <h4>Key Statutory Changes</h4>
        <ul>
          ${(activeAct.keyChanges || []).map(change => `
            <li class="timeline-change-li">
              <svg viewBox="0 0 24 24" width="16" height="16"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"/></svg>
              <span>${escapeHtml(change)}</span>
            </li>
          `).join('')}
        </ul>
      </div>

      <div class="timeline-changes-list" style="margin-top: 20px;">
        <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; margin-bottom: 12px;">
          <h4 style="margin-bottom: 0;">Impacted Act Sections (${visibleImpactedSecs.length})</h4>
          <div class="chapter-picker" id="timeline-chapter-picker">
            <button type="button" id="timeline-chapter-btn" class="chapter-picker-btn" aria-haspopup="listbox" aria-expanded="false">
              <span id="timeline-chapter-label">All Chapters</span>
              <span aria-hidden="true">&#9662;</span>
            </button>
            <div class="chapter-picker-backdrop" id="timeline-chapter-backdrop"></div>
            <div class="chapter-picker-menu chapter-picker-menu-right chapter-picker-menu-up" id="timeline-chapter-menu" role="listbox" aria-label="Filter Impacted Sections by Chapter">
              <div class="chapter-picker-menu-header">
                <strong>Filter by Chapter</strong>
                <button type="button" id="timeline-chapter-close" class="mobile-drawer-close" style="display: inline-flex; width: 28px; height: 28px; font-size: 1.1rem;" aria-label="Close chapters">&times;</button>
              </div>
              <div class="chapter-picker-options" id="timeline-chapter-options"></div>
            </div>
          </div>
        </div>
        <div style="display: flex; flex-direction: column; gap: 8px;">
          ${visibleImpactedSecs.map(s => `
            <button type="button" class="quick-btn timeline-impacted-sec-btn" data-sec-id="${s.id}">
              <strong>Sec ${escapeHtml(s.number)}</strong>
              <span>${escapeHtml(s.title)}</span>
              <span class="chevron">&rarr;</span>
            </button>
          `).join('')}
        </div>
      </div>
    </div>
  `;

  bindChapterPicker('timeline');
  renderChapterPickerOptions('timeline', {
    selectedId: state.timelineChapterFilter,
    includeAll: true,
    countsByChapter: timelineCounts,
    totalCount: amendedSecs.length,
    onSelect: (id) => {
      state.timelineChapterFilter = id;
      renderTimeline();
    }
  });

  panel.querySelectorAll('.timeline-impacted-sec-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      navigateToSection(btn.getAttribute('data-sec-id'));
    });
  });
}

// ==========================================
// 5. COMPARE ENGINE VIEW
// ==========================================

async function updateCompareVersionSelectors() {
  if (!document.getElementById('compare-section-picker')) return;

  const allAmended = sectionsData.filter(s => s.amendedYears && s.amendedYears.length > 0);
  const compareCounts = {};
  allAmended.forEach(s => {
    compareCounts[s.chapterId] = (compareCounts[s.chapterId] || 0) + 1;
  });

  renderChapterPickerOptions('compare', {
    selectedId: state.compareChapterFilter,
    includeAll: true,
    countsByChapter: compareCounts,
    totalCount: allAmended.length,
    onSelect: (id) => {
      state.compareChapterFilter = id;
      updateCompareVersionSelectors().then(() => renderCompareEngine());
    }
  });

  const filteredAmended = state.compareChapterFilter === 'all'
    ? allAmended
    : allAmended.filter(s => s.chapterId === state.compareChapterFilter);

  if (filteredAmended.length > 0 && !filteredAmended.some(s => s.id === state.compareSectionId)) {
    state.compareSectionId = filteredAmended[0].id;
  }

  const selectedSecObj = filteredAmended.find(s => s.id === state.compareSectionId) || filteredAmended[0];
  renderThemedPickerOptions('compare-section', {
    selectedValue: state.compareSectionId,
    labelText: selectedSecObj ? `Sec ${selectedSecObj.number} — ${selectedSecObj.title}` : 'Select Amended Section',
    items: filteredAmended.map(s => ({
      value: s.id,
      code: `Sec ${s.number}`,
      label: s.title
    })),
    onSelect: (val) => {
      state.compareSectionId = val;
      updateCompareVersionSelectors().then(() => renderCompareEngine());
    }
  });

  const section = await loadSectionDetails(state.compareSectionId);
  if (!section || !section.versions) return;

  const availableVersions = Object.keys(section.versions);
  availableVersions.sort((a, b) => {
    if (a === 'Latest') return 1;
    if (b === 'Latest') return -1;
    return parseInt(a, 10) - parseInt(b, 10);
  });

  if (!availableVersions.includes(state.compareVersionA)) {
    state.compareVersionA = availableVersions[0];
  }
  if (!availableVersions.includes(state.compareVersionB)) {
    state.compareVersionB = availableVersions[availableVersions.length - 1];
  }

  const versionItems = availableVersions.map(v => ({ value: v, label: `Version ${v}` }));

  renderThemedPickerOptions('compare-version-a', {
    selectedValue: state.compareVersionA,
    labelText: `Version ${state.compareVersionA}`,
    items: versionItems,
    onSelect: (val) => {
      state.compareVersionA = val;
      updateCompareVersionSelectors().then(() => renderCompareEngine());
    }
  });

  renderThemedPickerOptions('compare-version-b', {
    selectedValue: state.compareVersionB,
    labelText: `Version ${state.compareVersionB}`,
    items: versionItems,
    onSelect: (val) => {
      state.compareVersionB = val;
      updateCompareVersionSelectors().then(() => renderCompareEngine());
    }
  });

  const modeLabels = {
    inline: 'Inline (Track Changes)',
    side: 'Side-by-Side Comparison'
  };
  renderThemedPickerOptions('compare-mode', {
    selectedValue: state.compareLayout,
    labelText: modeLabels[state.compareLayout] || modeLabels.inline,
    items: [
      { value: 'inline', label: 'Inline (Track Changes)' },
      { value: 'side', label: 'Side-by-Side Comparison' }
    ],
    onSelect: (val) => {
      state.compareLayout = val;
      updateCompareVersionSelectors().then(() => renderCompareEngine());
    }
  });
}

async function renderCompareEngine() {
  const workspace = document.getElementById('compare-workspace-output');
  const statsBar = document.getElementById('compare-diff-stats');
  if (!workspace) return;

  workspace.innerHTML = `
    <div class="no-selection-placeholder">
      <div class="loading-spinner"></div>
      <p>Computing statutory diff...</p>
    </div>
  `;

  const section = await loadSectionDetails(state.compareSectionId);
  if (!section || !section.versions) {
    workspace.innerHTML = `
      <div class="no-selection-placeholder">
        <p style="color: var(--del-color);">Error loading comparison data.</p>
      </div>
    `;
    return;
  }

  workspace.innerHTML = '';

  const textA = section.versions[state.compareVersionA] || '';
  const textB = section.versions[state.compareVersionB] || '';
  const diffResult = diffLines(textA, textB);

  const additions = diffResult.filter(d => d.type === 'insert').length;
  const deletions = diffResult.filter(d => d.type === 'delete').length;
  if (statsBar) {
    statsBar.innerHTML = `
      <span class="diff-stat-pill diff-stat-add">+${additions} added</span>
      <span class="diff-stat-pill diff-stat-del">-${deletions} removed</span>
    `;
  }

  if (state.compareLayout === 'inline') {
    const inlineContainer = document.createElement('div');
    inlineContainer.className = 'diff-view-inline';

    let outputHtml = '';
    diffResult.forEach(item => {
      if (item.type === 'delete') {
        outputHtml += `<span class="del">- ${escapeHtml(item.text)}</span>\n`;
      } else if (item.type === 'insert') {
        outputHtml += `<span class="ins">+ ${escapeHtml(item.text)}</span>\n`;
      } else {
        outputHtml += `  ${escapeHtml(item.text)}\n`;
      }
    });

    inlineContainer.innerHTML = outputHtml;
    workspace.appendChild(inlineContainer);
  } else {
    const sideWrapper = document.createElement('div');
    sideWrapper.className = 'diff-view-side-wrapper';

    const { left, right } = alignDiffs(diffResult);

    const leftCol = document.createElement('div');
    leftCol.className = 'diff-side-column';
    leftCol.innerHTML = `
      <div class="diff-side-header">Base: Version ${escapeHtml(state.compareVersionA)}</div>
      <div class="diff-side-content" id="side-scroll-left"></div>
    `;

    const rightCol = document.createElement('div');
    rightCol.className = 'diff-side-column';
    rightCol.innerHTML = `
      <div class="diff-side-header">Target: Version ${escapeHtml(state.compareVersionB)}</div>
      <div class="diff-side-content" id="side-scroll-right"></div>
    `;

    const leftContent = leftCol.querySelector('.diff-side-content');
    const rightContent = rightCol.querySelector('.diff-side-content');

    let leftHtml = '';
    let rightHtml = '';

    for (let k = 0; k < left.length; k++) {
      const leftLine = left[k];
      const rightLine = right[k];

      if (leftLine === null) {
        leftHtml += `<div class="diff-empty-line">&nbsp;</div>\n`;
        rightHtml += `<span class="ins">+ ${escapeHtml(rightLine)}</span>\n`;
      } else if (rightLine === null) {
        leftHtml += `<span class="del">- ${escapeHtml(leftLine)}</span>\n`;
        rightHtml += `<div class="diff-empty-line">&nbsp;</div>\n`;
      } else if (leftLine !== rightLine) {
        leftHtml += `<span class="del">- ${escapeHtml(leftLine)}</span>\n`;
        rightHtml += `<span class="ins">+ ${escapeHtml(rightLine)}</span>\n`;
      } else {
        leftHtml += `  ${escapeHtml(leftLine)}\n`;
        rightHtml += `  ${escapeHtml(rightLine)}\n`;
      }
    }

    leftContent.innerHTML = leftHtml;
    rightContent.innerHTML = rightHtml;

    sideWrapper.appendChild(leftCol);
    sideWrapper.appendChild(rightCol);
    workspace.appendChild(sideWrapper);

    leftContent.addEventListener('scroll', () => {
      rightContent.scrollTop = leftContent.scrollTop;
    });
    rightContent.addEventListener('scroll', () => {
      leftContent.scrollTop = rightContent.scrollTop;
    });
  }
}

// ==========================================
// 6. GLOBAL SEARCH RESULTS VIEW
// ==========================================

async function renderSearchResults() {
  const output = document.getElementById('search-results-output');
  const summary = document.getElementById('search-results-summary');
  if (!output || !summary) return;

  output.innerHTML = '';

  const query = state.globalSearchQuery.toLowerCase().trim();
  if (query.length < 3) {
    summary.textContent = 'Enter at least 3 characters in the search box to search the entire Act.';
    output.innerHTML = `
      <div class="no-selection-placeholder" style="padding: 40px;">
        <p>Please enter a keyword of 3 or more characters to begin searching.</p>
      </div>
    `;
    return;
  }

  if (!searchIndexData) {
    output.innerHTML = `
      <div class="no-selection-placeholder" style="padding: 40px;">
        <div class="loading-spinner"></div>
        <p>Loading search index...</p>
      </div>
    `;
    try {
      await ensureSearchIndexLoaded();
    } catch (e) {
      console.error('Failed to load search index:', e);
      output.innerHTML = `
        <div class="no-selection-placeholder" style="padding: 40px; color: var(--del-color);">
          <p>Error loading search results. Please check your connection.</p>
        </div>
      `;
      return;
    }
    output.innerHTML = '';
  }

  const allMatches = [];
  const searchCounts = {};
  sectionsData.forEach(sec => {
    const rawBody = (searchIndexData && searchIndexData[sec.id]) || '';
    const text = rawBody.toLowerCase();
    const title = sec.title.toLowerCase();
    const number = sec.number.toLowerCase();

    if (text.includes(query) || title.includes(query) || number.includes(query)) {
      const sentences = rawBody.split(/[.\n]+/);
      let snippetText = '';
      for (const sentence of sentences) {
        if (sentence.toLowerCase().includes(query)) {
          snippetText = sentence.trim();
          break;
        }
      }
      if (!snippetText) {
        snippetText = rawBody.substring(0, 140).trim();
      }
      allMatches.push({ section: sec, snippet: snippetText });
      searchCounts[sec.chapterId] = (searchCounts[sec.chapterId] || 0) + 1;
    }
  });

  if (state.searchChapterFilter !== 'all' && !searchCounts[state.searchChapterFilter]) {
    state.searchChapterFilter = 'all';
  }

  renderChapterPickerOptions('search', {
    selectedId: state.searchChapterFilter,
    includeAll: true,
    countsByChapter: searchCounts,
    totalCount: allMatches.length,
    onSelect: (id) => {
      state.searchChapterFilter = id;
      renderSearchResults();
    }
  });

  const matches = state.searchChapterFilter === 'all'
    ? allMatches
    : allMatches.filter(m => m.section.chapterId === state.searchChapterFilter);

  summary.innerHTML = `Found <strong>${matches.length}</strong> sections referencing <strong>"${escapeHtml(state.globalSearchQuery)}"</strong>${state.searchChapterFilter !== 'all' ? ` in ${escapeHtml(getChapterLabelText(state.searchChapterFilter))}` : ''}.`;

  if (matches.length === 0) {
    output.innerHTML = `
      <div class="no-selection-placeholder" style="padding: 40px;">
        <p>No matches found. Try searching for "quorum", "license", "surcharge", or "tax".</p>
      </div>
    `;
    return;
  }

  matches.forEach(match => {
    const sec = match.section;
    const tierClass = sec.tier === 'General' ? 'general' : (sec.tier === 'Village Panchayat' ? 'vp' : 'zp');
    const regex = new RegExp(`(${escapeRegExp(state.globalSearchQuery)})`, 'gi');
    const highlightedSnippet = escapeHtml(match.snippet).replace(regex, '<span class="highlight-match">$1</span>');

    const card = document.createElement('div');
    card.className = 'update-item';
    card.innerHTML = `
      <div class="update-item-top">
        <span style="font-family: var(--font-title); font-size: 1rem; font-weight: 700; color: var(--accent-light);">
          Section ${escapeHtml(sec.number)}: ${escapeHtml(sec.title)}
        </span>
        <span class="badge badge-tier-${tierClass}">${escapeHtml(sec.tier)}</span>
      </div>
      <p style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
        ${highlightedSnippet || 'Keyword found in title or section index reference.'}
      </p>
    `;

    card.addEventListener('click', () => navigateToSection(sec.id));
    output.appendChild(card);
  });
}

// ==========================================
// CORE DIFF & LEGAL TEXT FORMATTERS
// ==========================================

function diffLines(textA, textB) {
  const linesA = textA.split('\n');
  const linesB = textB.split('\n');
  const n = linesA.length;
  const m = linesB.length;

  const dp = Array(n + 1).fill(null).map(() => Array(m + 1).fill(0));

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      if (linesA[i - 1] === linesB[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }

  let i = n, j = m;
  const result = [];

  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && linesA[i - 1] === linesB[j - 1]) {
      result.unshift({ type: 'unchanged', text: linesA[i - 1] });
      i--;
      j--;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      result.unshift({ type: 'insert', text: linesB[j - 1] });
      j--;
    } else {
      result.unshift({ type: 'delete', text: linesA[i - 1] });
      i--;
    }
  }

  return result;
}

function alignDiffs(diffResult) {
  const left = [];
  const right = [];
  let pendingDels = [];
  let pendingIns = [];

  function flush() {
    const max = Math.max(pendingDels.length, pendingIns.length);
    for (let k = 0; k < max; k++) {
      left.push(pendingDels[k] !== undefined ? pendingDels[k] : null);
      right.push(pendingIns[k] !== undefined ? pendingIns[k] : null);
    }
    pendingDels = [];
    pendingIns = [];
  }

  for (const item of diffResult) {
    if (item.type === 'delete') {
      pendingDels.push(item.text);
    } else if (item.type === 'insert') {
      pendingIns.push(item.text);
    } else {
      flush();
      left.push(item.text);
      right.push(item.text);
    }
  }
  flush();

  return { left, right };
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function escapeRegExp(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

let sectionLookupCache = null;
let sectionLookupSize = -1;

function normalizeSectionNumKey(num) {
  return String(num || '').trim().replace(/-/g, '').toUpperCase();
}

function findSectionByNumber(num) {
  if (!sectionLookupCache || sectionLookupSize !== sectionsData.length) {
    sectionLookupCache = new Map();
    sectionsData.forEach(s => {
      sectionLookupCache.set(normalizeSectionNumKey(s.number), s);
    });
    sectionLookupSize = sectionsData.length;
  }
  return sectionLookupCache.get(normalizeSectionNumKey(num)) || null;
}

/**
 * Turns statutory "section <N>" and compound section-list citations inside already-escaped text
 * into clickable links pointing to the referenced sections within this Act.
 */
function linkifySectionReferences(escapedText, currentSectionId = null) {
  if (!escapedText || sectionsData.length === 0) return escapedText;

  const phraseRe = /\b(sub-sections?|sections?)\s+(\d+(?:-[A-Za-z]+|[A-Za-z]+)?(?:\s*(?:,|and|or)\s*(?:sections?\s+)?\d+(?:-[A-Za-z]+|[A-Za-z]+)?)*)/gi;
  const externalActGuard = /^\s*of\s+(?:the\s+)?(?:Indian|Code|Representation|Specific|Criminal|Civil|Transfer|Evidence|Contract|Limitation|Registration|Municipalit|Goa\s+(?!Panchayat)|Central\s+Act|\d{4}\b)/i;

  return escapedText.replace(phraseRe, (fullMatch, prefix, listStr, offset) => {
    if (prefix.toLowerCase().startsWith('sub-')) return fullMatch;

    const afterText = escapedText.slice(offset + fullMatch.length);
    if (externalActGuard.test(afterText)) return fullMatch;

    const makeAnchor = (sec, displayText) =>
      `<a href="#section-${escapeHtml(sec.id)}" class="section-ref-link" data-sec-id="${escapeHtml(sec.id)}" title="Go to Section ${escapeHtml(sec.number)}: ${escapeHtml(sec.title)}">${displayText}</a>`;

    const isSingleRef = !/(?:,|\band\b|\bor\b)/i.test(listStr);
    if (isSingleRef) {
      const target = findSectionByNumber(listStr);
      if (!target || target.id === currentSectionId) return fullMatch;
      return makeAnchor(target, fullMatch);
    }

    const tokenRe = /(?:(\bsections?\s+))?(\d+(?:-[A-Za-z]+|[A-Za-z]+)?)/gi;
    let linkedAny = false;
    const linkedList = listStr.replace(tokenRe, (tokMatch, innerSecWord, num) => {
      const target = findSectionByNumber(num);
      if (!target || target.id === currentSectionId) return tokMatch;
      linkedAny = true;
      return makeAnchor(target, tokMatch);
    });

    return linkedAny ? `${prefix} ${linkedList}` : fullMatch;
  });
}

function formatLegalText(text, currentSectionId = null) {
  if (!text) return '';

  const rawLines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);
  const cleanedLines = [];

  rawLines.forEach(line => {
    const splitMatch = line.match(/^(\d+(?:-[A-Z]+)?(?:-Z-[A-Z]+)?\.\s+[A-Z][^—]*?\.\s*—+)\s*(.*)$/s);
    if (splitMatch) {
      cleanedLines.push(splitMatch[1].trim());
      cleanedLines.push(splitMatch[2].trim());
    } else {
      cleanedLines.push(line);
    }
  });

  const paragraphs = [];

  const isNewBlock = (line) => {
    if (/^\d+(?:-[A-Z]+)?(?:-Z-[A-Z]+)?\.\s+[A-Z]/.test(line)) return true;
    if (/^[—\s]*\(\d+[A-Z]?\)/.test(line)) return true;
    if (/^[—\s]*\([a-z]+\)/.test(line)) return true;
    if (/^[—\s]*\([ivx]+\)/.test(line)) return true;
    if (line.startsWith('Provided that') || line.startsWith('Provided further that') || line.startsWith('Provided, however, that')) return true;
    if (line.startsWith('Explanation')) return true;
    return false;
  };

  cleanedLines.forEach(line => {
    if (paragraphs.length === 0) {
      paragraphs.push(line);
      return;
    }

    const lastIndex = paragraphs.length - 1;
    const lastLine = paragraphs[lastIndex];
    let shouldMerge = false;

    if (!isNewBlock(line)) {
      const isPrevHeading = /^(\d+(?:-[A-Z]+)?(?:-Z-[A-Z]+)?)\.\s+/.test(lastLine);
      if (!isPrevHeading) {
        const endsWithTerminal = /[.;:]\s*$/.test(lastLine);
        if (!endsWithTerminal || /^[a-z]/.test(line)) {
          shouldMerge = true;
        }
      }
    }

    if (shouldMerge) {
      paragraphs[lastIndex] = lastLine + ' ' + line;
    } else {
      paragraphs.push(line);
    }
  });

  const renderProse = (raw) => linkifySectionReferences(escapeHtml(raw), currentSectionId);

  let html = '';
  paragraphs.forEach(para => {
    const titleRegex = /^(\d+(?:-[A-Z]+)?(?:-Z-[A-Z]+)?)\.\s+.*?\.\s*—+\s*$/;
    if (titleRegex.test(para)) return;

    if (para.startsWith('Provided that') || para.startsWith('Provided further that') || para.startsWith('Provided, however, that')) {
      html += `<div class="legal-proviso">${renderProse(para)}</div>`;
      return;
    }

    if (para.startsWith('Explanation')) {
      html += `<div class="legal-explanation">${renderProse(para)}</div>`;
      return;
    }

    const subSecMatch = para.match(/^[—\s]*\((\d+[A-Z]?)\)\s*(.*)$/s);
    if (subSecMatch) {
      html += `
        <div class="legal-subsection">
          <span class="legal-num">(${escapeHtml(subSecMatch[1])})</span>
          <span class="legal-body">${renderProse(subSecMatch[2])}</span>
        </div>
      `;
      return;
    }

    const clauseMatch = para.match(/^[—\s]*\(([a-z]+)\)\s*(.*)$/s);
    if (clauseMatch) {
      html += `
        <div class="legal-clause">
          <span class="legal-num">(${escapeHtml(clauseMatch[1])})</span>
          <span class="legal-body">${renderProse(clauseMatch[2])}</span>
        </div>
      `;
      return;
    }

    const subClauseMatch = para.match(/^[—\s]*\(([ivx]+)\)\s*(.*)$/s);
    if (subClauseMatch) {
      html += `
        <div class="legal-subclause">
          <span class="legal-num">(${escapeHtml(subClauseMatch[1])})</span>
          <span class="legal-body">${renderProse(subClauseMatch[2])}</span>
        </div>
      `;
      return;
    }

    html += `<p class="legal-paragraph">${renderProse(para)}</p>`;
  });

  return html;
}

function highlightSearchQueryInElement(element, query) {
  if (!element || !query || query.length < 3) return;
  const regex = new RegExp(`(${escapeRegExp(query)})`, 'gi');

  function walk(node) {
    if (node.nodeType === 3) {
      const parent = node.parentNode;
      if (parent && parent.classList && parent.classList.contains('highlight-match')) {
        return;
      }
      const text = node.nodeValue;
      if (regex.test(text)) {
        const span = document.createElement('span');
        span.innerHTML = escapeHtml(text).replace(regex, '<span class="highlight-match">$1</span>');
        parent.replaceChild(span, node);
      }
    } else {
      Array.from(node.childNodes).forEach(walk);
    }
  }
  walk(element);
}
