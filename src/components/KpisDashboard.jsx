import React, { useState, useMemo, useEffect, useRef } from 'react';
import { db } from '../services/firebase';
import { collection, getDocs, query, where, limit, orderBy, onSnapshot, getDocsFromCache, getDocsFromServer } from 'firebase/firestore';
import { useBoundStore } from '../store/useBoundStore';
import WebhookLogsTab from './WebhookLogsTab';
import CRMImporterTab from './CRMImporterTab';
import MultiSelectFilter from './MultiSelectFilter';
import CompanyDeptTreeFilter from './CompanyDeptTreeFilter';
import { 
  Phone, 
  PhoneIncoming, 
  PhoneOutgoing, 
  Clock, 
  User, 
  Users, 
  Search, 
  FileText, 
  Volume2, 
  Play, 
  Pause, 
  TrendingUp, 
  Calendar, 
  CheckCircle2, 
  Briefcase,
  Sliders,
  ChevronRight,
  Filter,
  RefreshCw,
  Sparkles,
  AlertCircle,
  Info,
  FolderDown
} from 'lucide-react';

const CA_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/London',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

const GB_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false
});

// Formats seconds to a readable string (e.g. 2h 15m or 4m 12s)
const formatDuration = (seconds) => {
  if (!seconds || isNaN(seconds)) return '0s';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  
  if (hrs > 0) {
    return `${hrs}h ${mins}m`;
  }
  if (mins > 0) {
    return `${mins}m ${secs}s`;
  }
  return `${secs}s`;
};

const CRMContactLink = ({ phone, defaultName, companyId, crmId, crmRef, crmName, crmType, crmCompany, classificationSource, aiReason }) => {
  const [crmData, setCrmData] = useState(() => {
    if (crmId && crmName) {
      return {
        matched: true,
        id: crmId,
        crmRef: crmRef || '',
        name: crmName,
        type: crmType || (crmId.startsWith('ca-') ? 'CANDIDATE' : crmId.startsWith('ct-') ? 'CONTACT' : crmId.startsWith('cy-') ? 'COMPANY' : 'CONTACT'),
        company: crmCompany || ''
      };
    }
    const clean = (phone || '').replace(/[^0-9+]/g, '').trim();
    if (clean && window._crmCache && window._crmCache[`${clean}_${companyId || ''}`]) {
      return window._crmCache[`${clean}_${companyId || ''}`];
    }
    return null;
  });

  const [isLoadingLookup, setIsLoadingLookup] = useState(false);

  useEffect(() => {
    if (crmId && crmName) {
      setCrmData({
        matched: true,
        id: crmId,
        crmRef: crmRef || '',
        name: crmName,
        type: crmType || (crmId.startsWith('ca-') ? 'CANDIDATE' : crmId.startsWith('ct-') ? 'CONTACT' : crmId.startsWith('cy-') ? 'COMPANY' : 'CONTACT'),
        company: crmCompany || ''
      });
      return;
    }
    const clean = (phone || '').replace(/[^0-9+]/g, '').trim();
    if (clean && window._crmCache && window._crmCache[`${clean}_${companyId || ''}`]) {
      setCrmData(window._crmCache[`${clean}_${companyId || ''}`]);
    }
  }, [crmId, crmRef, crmName, crmType, crmCompany, phone, companyId]);

  // Automatic background lookup for unclassified phone numbers or missing reference numbers
  useEffect(() => {
    if (crmData && crmData.matched && (crmData.crmRef || !phone)) return;
    if (!phone) return;
    const clean = phone.replace(/[^0-9+]/g, '').trim();
    if (clean.length < 6) return;

    const cacheKey = `${clean}_${companyId || ''}`;
    if (window._crmCache && window._crmCache[cacheKey]) {
      if (window._crmCache[cacheKey].matched) {
        setCrmData(window._crmCache[cacheKey]);
      }
      return;
    }

    if (!window._crmInFlight) window._crmInFlight = {};
    if (window._crmInFlight[cacheKey]) {
      window._crmInFlight[cacheKey].then(d => {
        if (d && d.matched) setCrmData(d);
      });
      return;
    }

    let active = true;
    window._crmInFlight[cacheKey] = fetch(`/api/crm-lookup?phone=${encodeURIComponent(clean)}&companyId=${companyId || ''}`)
      .then(r => r.json())
      .then(d => {
        if (!window._crmCache) window._crmCache = {};
        window._crmCache[cacheKey] = d;
        if (active && d && d.matched) {
          setCrmData(d);
          try {
            window.dispatchEvent(new CustomEvent('crm-cache-updated', { detail: { cacheKey, data: d, phone: clean } }));
          } catch (e) {}
        }
        return d;
      })
      .catch(err => {
        console.warn('Auto CRM lookup failed for', clean, err.message);
        return { matched: false };
      })
      .finally(() => {
        delete window._crmInFlight[cacheKey];
      });

    return () => {
      active = false;
    };
  }, [phone, companyId, crmData]);

  const handleManualLookup = async (e) => {
    e.stopPropagation();
    e.preventDefault();
    if (!phone || isLoadingLookup) return;
    const clean = phone.replace(/[^0-9+]/g, '').trim();
    if (clean.length < 6) return;

    const cacheKey = `${clean}_${companyId || ''}`;
    if (window._crmCache && window._crmCache[cacheKey]) {
      setCrmData(window._crmCache[cacheKey]);
      return;
    }

    setIsLoadingLookup(true);
    try {
      const res = await fetch(`/api/crm-lookup?phone=${encodeURIComponent(clean)}&companyId=${companyId || ''}`);
      const d = await res.json();
      if (!window._crmCache) window._crmCache = {};
      if (d && d.matched) {
        window._crmCache[cacheKey] = d;
        setCrmData(d);
        try {
          window.dispatchEvent(new CustomEvent('crm-cache-updated', { detail: { cacheKey, data: d, phone: clean } }));
        } catch (e) {}
      } else {
        window._crmCache[cacheKey] = { matched: false };
        setCrmData({ matched: false });
      }
    } catch (err) {
      console.error('Manual CRM lookup failed:', err);
    } finally {
      setIsLoadingLookup(false);
    }
  };

  if (crmData && crmData.matched) {
    let linkPath = (crmData.type || '').toLowerCase();
    if (linkPath.includes('cand') || (crmData.id && crmData.id.startsWith('ca-'))) linkPath = 'candidate';
    else if (linkPath.includes('comp') || (crmData.id && crmData.id.startsWith('cy-'))) linkPath = 'company';
    else linkPath = 'contact';

    const linkUrl = `https://secure.recruitly.io/${linkPath}?id=${crmData.id}`;
    return (
      <a 
        href={linkUrl} 
        target="_blank" 
        rel="noopener noreferrer" 
        title={`${crmData.name} (${crmData.type})${crmData.company ? ` - ${crmData.company}` : ''}`}
        style={{ 
          color: '#E8611A',
          fontWeight: 600, 
          textDecoration: 'underline',
          cursor: 'pointer'
        }}
      >
        🔗 {crmData.name}
      </a>
    );
  }

  const tooltipTitle = aiReason ? `AI Analyzed: ${aiReason}` : defaultName;
  const canLookup = Boolean(phone && phone.replace(/[^0-9+]/g, '').trim().length >= 6 && !crmData?.matched);

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
      <span title={tooltipTitle}>{defaultName}</span>
      {canLookup && (
        <button
          onClick={handleManualLookup}
          title="Lookup this number in Recruitly CRM"
          style={{
            background: 'none',
            border: 'none',
            padding: 0,
            cursor: 'pointer',
            fontSize: '11px',
            opacity: isLoadingLookup ? 1 : 0.45,
            transition: 'opacity 0.2s',
            lineHeight: 1
          }}
          onMouseEnter={(e) => e.currentTarget.style.opacity = '1'}
          onMouseLeave={(e) => { if (!isLoadingLookup) e.currentTarget.style.opacity = '0.45'; }}
        >
          {isLoadingLookup ? '⏳' : '🔍'}
        </button>
      )}
    </span>
  );
};

// Helper to ensure reference is cleanly formatted as CA-XXXXX, CT-XXXXX, or CY-XXXXX
const formatPartyReference = (rawRef, type) => {
  if (!rawRef) return '';
  const s = String(rawRef).trim();
  if (!s) return '';
  if (/^[A-Za-z]{2,3}-/i.test(s)) return s.toUpperCase();
  const lower = (type || '').toLowerCase();
  const prefix = lower.includes('cand') ? 'CA-' : lower.includes('comp') ? 'CY-' : 'CT-';
  return `${prefix}${s}`;
};

// Formats candidate vs client party type badges with direct CRM Reference (CA-XXXXX, CT-XXXXX, CY-XXXXX) link
const PartyTypeBadge = ({ targetType, classificationSource, crmId, crmRef, aiReason, phone, companyId }) => {
  const [cachedCrm, setCachedCrm] = useState(() => {
    const clean = (phone || '').replace(/[^0-9+]/g, '').trim();
    if (clean && window._crmCache && window._crmCache[`${clean}_${companyId || ''}`]) {
      return window._crmCache[`${clean}_${companyId || ''}`];
    }
    return null;
  });

  useEffect(() => {
    const clean = (phone || '').replace(/[^0-9+]/g, '').trim();
    const handleCacheUpdate = (e) => {
      if (clean && (e.detail?.phone === clean || e.detail?.cacheKey === `${clean}_${companyId || ''}`)) {
        setCachedCrm(e.detail.data);
      }
    };
    window.addEventListener('crm-cache-updated', handleCacheUpdate);
    return () => window.removeEventListener('crm-cache-updated', handleCacheUpdate);
  }, [phone, companyId]);

  // Background lookup if reference is not yet known but phone is present
  useEffect(() => {
    if (crmRef || cachedCrm?.crmRef || cachedCrm?.referenceNumber) return;
    if (!phone) return;
    const clean = phone.replace(/[^0-9+]/g, '').trim();
    if (clean.length < 6) return;

    const cacheKey = `${clean}_${companyId || ''}`;
    if (window._crmCache && window._crmCache[cacheKey]) {
      if (window._crmCache[cacheKey].matched) {
        setCachedCrm(window._crmCache[cacheKey]);
      }
      return;
    }

    if (!window._crmInFlight) window._crmInFlight = {};
    if (window._crmInFlight[cacheKey]) {
      window._crmInFlight[cacheKey].then(d => {
        if (d && d.matched) setCachedCrm(d);
      });
      return;
    }

    let active = true;
    window._crmInFlight[cacheKey] = fetch(`/api/crm-lookup?phone=${encodeURIComponent(clean)}&companyId=${companyId || ''}`)
      .then(r => r.json())
      .then(d => {
        if (!window._crmCache) window._crmCache = {};
        window._crmCache[cacheKey] = d;
        if (active && d && d.matched) {
          setCachedCrm(d);
          try {
            window.dispatchEvent(new CustomEvent('crm-cache-updated', { detail: { cacheKey, data: d, phone: clean } }));
          } catch (e) {}
        }
        return d;
      })
      .catch(() => ({ matched: false }))
      .finally(() => {
        delete window._crmInFlight[cacheKey];
      });

    return () => { active = false; };
  }, [phone, companyId, crmRef, cachedCrm]);

  const effectiveCrmId = crmId || (cachedCrm && cachedCrm.matched ? cachedCrm.id : '');
  const rawRef = crmRef || (cachedCrm && cachedCrm.matched ? (cachedCrm.crmRef || cachedCrm.referenceNumber) : '') || '';
  const matchedType = cachedCrm && cachedCrm.matched
    ? (cachedCrm.targetType || (cachedCrm.type?.toLowerCase().includes('cand') ? 'Candidate' : 'Client'))
    : targetType;
  const effectiveType = matchedType || '';
  const isCand = effectiveType === 'Candidate';
  const effectiveRef = formatPartyReference(rawRef, effectiveType);

  // If completely unclassified (no CRM match and no AI classification)
  if (!effectiveType && !effectiveCrmId && !effectiveRef) {
    return (
      <span
        title="Unclassified: Checking Recruitly CRM..."
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          padding: '2px 7px',
          borderRadius: '4px',
          fontSize: '10px',
          fontWeight: 600,
          backgroundColor: 'var(--bg-secondary)',
          color: 'var(--text-muted)',
          border: '1px dashed var(--border-color)',
          whiteSpace: 'nowrap'
        }}
      >
        Unclassified
      </span>
    );
  }

  let title = `${effectiveType || 'Client'}`;
  const isAi = classificationSource === 'ai_transcript';
  if (effectiveRef) {
    title = `Recruitly ${effectiveType || 'Record'} (${effectiveRef})`;
  } else if (isAi) {
    title = `AI Transcript Classified: ${aiReason || 'Analyzed conversation content'}`;
  }

  let linkPath = 'candidate';
  if (effectiveType === 'Candidate' || effectiveRef.startsWith('CA-') || (effectiveCrmId && effectiveCrmId.startsWith('ca-'))) {
    linkPath = 'candidate';
  } else if (effectiveRef.startsWith('CY-') || (effectiveCrmId && effectiveCrmId.startsWith('cy-'))) {
    linkPath = 'company';
  } else {
    linkPath = 'contact';
  }

  const linkUrl = effectiveCrmId 
    ? `https://secure.recruitly.io/${linkPath}?id=${effectiveCrmId}` 
    : (effectiveRef ? `https://secure.recruitly.io/${linkPath}?ref=${encodeURIComponent(effectiveRef)}` : null);

  // Reference is displayed. Never display raw internal CRM database ID/hex hash.
  const displayLabel = effectiveRef 
    ? effectiveRef 
    : (effectiveCrmId ? (isCand ? 'CA-Ref' : 'CT-Ref') : '');

  return (
    <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-start', gap: '2px' }}>
      <span
        title={title}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          padding: '2px 7px',
          borderRadius: '4px',
          fontSize: '11px',
          fontWeight: 600,
          backgroundColor: isCand ? 'rgba(139, 92, 246, 0.12)' : 'rgba(245, 158, 11, 0.12)',
          color: isCand ? 'rgb(124, 58, 237)' : 'rgb(217, 119, 6)',
          border: `1px solid ${isCand ? 'rgba(139, 92, 246, 0.25)' : 'rgba(245, 158, 11, 0.25)'}`,
          whiteSpace: 'nowrap'
        }}
      >
        {isAi && <span style={{ fontSize: '11px', marginRight: '3px' }}>🤖</span>}
        {effectiveType || (effectiveRef.startsWith('CA-') ? 'Candidate' : 'Client')}
      </span>

      {(effectiveRef || effectiveCrmId) ? (
        <a
          href={linkUrl || '#'}
          target="_blank"
          rel="noopener noreferrer"
          title={`Open in Recruitly CRM (${effectiveRef || 'Profile'})`}
          onClick={(e) => {
            e.stopPropagation();
            if (!linkUrl) e.preventDefault();
          }}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '2px',
            fontSize: '10px',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
            fontWeight: 700,
            color: '#E8611A',
            textDecoration: 'underline',
            cursor: 'pointer',
            paddingLeft: '2px',
            lineHeight: 1.1
          }}
        >
          <span>🔗 {displayLabel}</span>
        </a>
      ) : null}
    </div>
  );
};

// Formats raw Dialpad dispositions (e.g. "Candidate~NoAnswer") into pretty styled pills
const renderDispositionBadges = (dispositionStr, isConnected) => {
  if (isConnected === false) {
    return (
      <span style={{
        padding: '3px 8px',
        borderRadius: '4px',
        fontSize: '10px',
        fontWeight: 700,
        backgroundColor: 'rgba(239, 68, 68, 0.1)',
        color: 'var(--danger)'
      }}>
        Missed
      </span>
    );
  }
  const disp = dispositionStr || '';
  if (!disp || disp.toLowerCase() === 'connected' || disp.toLowerCase() === 'undefined') {
    return (
      <span style={{
        padding: '3px 8px',
        borderRadius: '4px',
        fontSize: '10px',
        fontWeight: 700,
        backgroundColor: 'rgba(16, 185, 129, 0.1)',
        color: 'var(--success)'
      }}>
        Connected
      </span>
    );
  }

  const items = disp.split(',').map(s => s.trim()).filter(Boolean);
  return (
    <div style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '4px', justifyContent: 'center' }}>
      {items.map((item, idx) => {
        const formatted = item.replace(/~/g, ' — ');
        let bgColor = 'rgba(245, 158, 11, 0.1)';
        let color = 'var(--warning)';
        const lower = item.toLowerCase();
        
        if (lower.includes('interview')) {
          bgColor = 'rgba(139, 92, 246, 0.15)';
          color = 'rgb(139, 92, 246)';
        } else if (lower.includes('vc') || lower.includes('video')) {
          bgColor = 'rgba(59, 130, 246, 0.15)';
          color = 'var(--primary)';
        } else if (lower.includes('pq') || lower.includes('qualify')) {
          bgColor = 'rgba(16, 185, 129, 0.15)';
          color = 'var(--success)';
        } else if (lower.includes('noanswer') || lower.includes('missed') || lower.includes('voicemail')) {
          bgColor = 'rgba(239, 68, 68, 0.1)';
          color = '#ef4444';
        }
        
        return (
          <span key={idx} style={{
            padding: '3px 8px',
            borderRadius: '4px',
            fontSize: '10px',
            fontWeight: 700,
            backgroundColor: bgColor,
            color: color,
            whiteSpace: 'nowrap'
          }}>
            {formatted}
          </span>
        );
      })}
    </div>
  );
};

// Helper to render color-coded effectiveness & productivity badges
const renderPercentageBadge = (pct) => {
  if (pct === undefined || pct === null) return <span style={{ color: 'var(--text-muted)' }}>-</span>;
  const num = Number(pct);
  let bgColor = 'rgba(239, 68, 68, 0.1)';
  let color = 'var(--danger)';
  if (num >= 80) {
    bgColor = 'rgba(16, 185, 129, 0.1)';
    color = 'var(--success)';
  } else if (num >= 50) {
    bgColor = 'rgba(245, 158, 11, 0.1)';
    color = 'var(--warning)';
  }
  return (
    <span style={{
      padding: '4px 8px',
      borderRadius: '12px',
      fontSize: '11px',
      fontWeight: 700,
      backgroundColor: bgColor,
      color: color,
      display: 'inline-block'
    }}>
      {num}%
    </span>
  );
};

export default function KpisDashboard({ 
  staff, 
  companies, 
  currentUser, 
  onShowToast, 
  placements = [],
  activeSubTabProp,
  setActiveSubTabProp
}) {
  const staffMap = useMemo(() => new Map(staff.map(s => [s.id, s])), [staff]);

  // Helper to determine if a staff member is tracked in KPIs
  const isStaffDialpadTracked = (s) => {
    if (s.status === 'exited') return false; // Filter out exited employees
    if (s.dialpadTracked === false) return false;
    if (s.dialpadTracked === true) return true;
    const email = (s.businessEmail || s.personalEmail || '').toLowerCase();
    if (email.includes('@talent-h.com')) {
      return false;
    }
    return true;
  };



  // Firestore data states
  const [kpiDocs, setKpiDocs] = useState([]);
  const [liveCalls, setLiveCalls] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingCalls, setIsLoadingCalls] = useState(false);
  const [hasRealCalls, setHasRealCalls] = useState(false);

  // Dashboard view states
  const [localActiveSubTab, setLocalActiveSubTab] = useState('overview');
  const activeSubTab = activeSubTabProp || localActiveSubTab;
  const setActiveSubTab = setActiveSubTabProp || setLocalActiveSubTab;

  // Call Logs time filtering states
  const [callsTimeRange, setCallsTimeRange] = useState('today'); // today, yesterday, this_week, this_month, custom
  const [callsCustomStartDate, setCallsCustomStartDate] = useState('');
  const [callsCustomEndDate, setCallsCustomEndDate] = useState('');

  // Call Logs search & pagination states
  const [callLogsSearch, setCallLogsSearch] = useState('');
  const [debouncedCallLogsSearch, setDebouncedCallLogsSearch] = useState('');
  
  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedCallLogsSearch(callLogsSearch);
    }, 200);
    return () => clearTimeout(handler);
  }, [callLogsSearch]);

  const [callLogsDirection, setCallLogsDirection] = useState('all'); // 'all' | 'inbound' | 'outbound'
  const [callLogsPage, setCallLogsPage] = useState(1);
  const callLogsPageSize = 10;
  
  // Call Logs sorting states
  const [callLogsSortField, setCallLogsSortField] = useState('date'); // 'date' | 'staffName' | 'direction' | 'targetName' | 'targetType' | 'duration' | 'disposition' | 'benchmark'
  const [callLogsSortDirection, setCallLogsSortDirection] = useState('desc'); // 'asc' | 'desc'

  // Overview tab sorting states
  const [overviewSortField, setOverviewSortField] = useState('calls'); // default sort by calls
  const [overviewSortAsc, setOverviewSortAsc] = useState(false); // default descending

  const [callLogsSubFilter, setCallLogsSubFilter] = useState('all'); // 'all' | 'connected' | 'client' | 'candidate' | 'over5m' | 'over10m' | 'callback' | 'alpha'

  const [drillDownModal, setDrillDownModal] = useState(null); // null | { staffName, category, dateText, calls: [], isLoading: true }

  // Qandle attendance & productivity states
  const [qandleDocs, setQandleDocs] = useState([]);
  const [isLoadingQandle, setIsLoadingQandle] = useState(false);
  const [qandleSearch, setQandleSearch] = useState('');
  const [debouncedQandleSearch, setDebouncedQandleSearch] = useState('');
  const [qandlePage, setQandlePage] = useState(1);
  const [qandleSortField, setQandleSortField] = useState('date');
  const [qandleSortDirection, setQandleSortDirection] = useState('desc');
  const [qandleTimeRange, setQandleTimeRange] = useState('today');
  const [qandleCustomStartDate, setQandleCustomStartDate] = useState('');
  const [qandleCustomEndDate, setQandleCustomEndDate] = useState('');
  const [qandleRefreshTrigger, setQandleRefreshTrigger] = useState(0);
  const [isSyncingQandle, setIsSyncingQandle] = useState(false);
  const [syncQandleError, setSyncQandleError] = useState('');
  const [syncQandleSuccess, setSyncQandleSuccess] = useState('');

  // CRM Activities states
  const [crmDocs, setCrmDocs] = useState([]);
  const [isLoadingCrm, setIsLoadingCrm] = useState(false);
  const [crmSearch, setCrmSearch] = useState('');
  const [debouncedCrmSearch, setDebouncedCrmSearch] = useState('');
  const [crmPage, setCrmPage] = useState(1);
  const [crmSortField, setCrmSortField] = useState('timestamp');
  const [crmSortDirection, setCrmSortDirection] = useState('desc');
  const [crmTimeRange, setCrmTimeRange] = useState('today');
  const [crmCustomStartDate, setCrmCustomStartDate] = useState('');
  const [crmCustomEndDate, setCrmCustomEndDate] = useState('');
  const [crmActivityFilter, setCrmActivityFilter] = useState('all'); // 'all' | 'cv_sent' | 'speculative_cv' | 'interview' | 'opportunity' | 'placement'

  // CRM Detail Modal States
  const [selectedCrmActivity, setSelectedCrmActivity] = useState(null);
  const [candidateActivities, setCandidateActivities] = useState([]);
  const [clientActivities, setClientActivities] = useState([]);
  const [isLoadingModalHistory, setIsLoadingModalHistory] = useState(false);

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedQandleSearch(qandleSearch);
    }, 200);
    return () => clearTimeout(handler);
  }, [qandleSearch]);

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedCrmSearch(crmSearch);
    }, 200);
    return () => clearTimeout(handler);
  }, [crmSearch]);

  // Background polling for Qandle sync every 3 minutes
  useEffect(() => {
    let intervalId = null;

    const runSilentSync = async () => {
      // Only run if active tab is overview or qandle
      if (activeSubTab !== 'overview' && activeSubTab !== 'qandle') return;

      try {
        const secret = 'qandle-talent-kpi-hub-key-2026';
        // Run with bypassTimecheck=false to respect timezone and shift hours filtering
        const res = await fetch(`/api/qandle/sync?secret=${secret}&bypassTimecheck=false`);
        const data = await res.json();
        if (res.ok && data.success) {
          // If data was updated or synced, trigger a refresh of Qandle docs in the dashboard
          setQandleRefreshTrigger(prev => prev + 1);
        }
      } catch (err) {
        console.error('Background Qandle sync error:', err);
      }
    };

    if (activeSubTab === 'overview' || activeSubTab === 'qandle') {
      // Set interval for 3 minutes (180,000ms)
      intervalId = setInterval(runSilentSync, 180000);
    }

    return () => {
      if (intervalId) clearInterval(intervalId);
    };
  }, [activeSubTab]);

  // Performance Scorecard sorting states
  const [perfSortField, setPerfSortField] = useState('totalCalls'); // 'recruiter' | 'division' | 'totalCalls' | 'totalTalkTime' | 'callsOver5Min' | 'cvsSent' | 'interviews' | 'jobsTaken'
  const [perfSortDirection, setPerfSortDirection] = useState('desc'); // 'asc' | 'desc'

  // Multi-select KPI target assignment states
  const [selectedStaffIds, setSelectedStaffIds] = useState([]); // Array of staff IDs for bulk target setting

  const handleSyncQandle = async () => {
    setIsSyncingQandle(true);
    setSyncQandleError('');
    setSyncQandleSuccess('');
    try {
      const secret = 'qandle-talent-kpi-hub-key-2026';
      const res = await fetch(`/api/qandle/sync?secret=${secret}&bypassTimecheck=true`);
      const data = await res.json();
      if (res.ok && data.success) {
        setSyncQandleSuccess(data.message || 'Sync completed successfully!');
        setQandleRefreshTrigger(prev => prev + 1);
        setTimeout(() => setSyncQandleSuccess(''), 5000);
      } else {
        setSyncQandleError(data.error || 'Failed to sync with Qandle API.');
        setTimeout(() => setSyncQandleError(''), 5000);
      }
    } catch (err) {
      setSyncQandleError(err.message || 'An error occurred during sync.');
      setTimeout(() => setSyncQandleError(''), 5000);
    } finally {
      setIsSyncingQandle(false);
    }
  };

  const handleSort = (field) => {
    if (callLogsSortField === field) {
      setCallLogsSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setCallLogsSortField(field);
      setCallLogsSortDirection('desc');
    }
  };

  const renderSortIndicator = (field) => {
    if (callLogsSortField !== field) return null;
    return callLogsSortDirection === 'asc' ? ' ▲' : ' ▼';
  };

  const handlePerfSort = (field) => {
    if (perfSortField === field) {
      setPerfSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setPerfSortField(field);
      setPerfSortDirection('desc');
    }
  };

  const renderPerfSortIndicator = (field) => {
    if (perfSortField !== field) return null;
    return perfSortDirection === 'asc' ? ' ▲' : ' ▼';
  };

  const handleQandleSort = (field) => {
    if (qandleSortField === field) {
      setQandleSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setQandleSortField(field);
      setQandleSortDirection('desc');
    }
  };

  const renderQandleSortIndicator = (field) => {
    if (qandleSortField !== field) return null;
    return qandleSortDirection === 'asc' ? ' ▲' : ' ▼';
  };

  // Recruiter Mapping edit states
  const [mappingSearch, setMappingSearch] = useState('');
  const [editingStaffId, setEditingStaffId] = useState(null);
  const [editingAliases, setEditingAliases] = useState('');
  const [editingQandleEmail, setEditingQandleEmail] = useState('');
  const [editingDialpadEmail, setEditingDialpadEmail] = useState('');
  const [editingRecruitlyEmail, setEditingRecruitlyEmail] = useState('');
  const [editingTimezone, setEditingTimezone] = useState('Europe/London');
  const [editingWorkHoursStart, setEditingWorkHoursStart] = useState('08:00');
  const [editingWorkHoursEnd, setEditingWorkHoursEnd] = useState('18:00');
  const [selectedMappingStaffIds, setSelectedMappingStaffIds] = useState([]);
  const [isBulkEditingMapping, setIsBulkEditingMapping] = useState(false);
  const [bulkTimezone, setBulkTimezone] = useState('Europe/London');
  const [bulkWorkHoursStart, setBulkWorkHoursStart] = useState('08:00');
  const [bulkWorkHoursEnd, setBulkWorkHoursEnd] = useState('18:00');

  // Provider users for dropdown mappings (Qandle, Dialpad, Recruitly)
  const [providerUsers, setProviderUsers] = useState({ qandle: [], dialpad: [], recruitly: [] });
  const [loadingProviders, setLoadingProviders] = useState(false);
  const [providersLastRefreshed, setProvidersLastRefreshed] = useState(null);
  const [customInputToggles, setCustomInputToggles] = useState({});

  // Helper to find a suggested provider user for a staff member
  const findSuggestedProviderUser = (staffMember, userList) => {
    if (!staffMember || !userList || userList.length === 0) return null;
    const staffName = (staffMember.fullName || '').toLowerCase().trim();
    const staffParts = staffName.split(/\s+/).filter(Boolean);
    const staffFirst = staffParts[0] || '';
    const staffLast = staffParts[staffParts.length - 1] || '';
    const staffEmail = (staffMember.businessEmail || staffMember.personalEmail || '').toLowerCase().trim();

    // 1. Direct email match
    let match = userList.find(u => u.email && (
      u.email === staffEmail ||
      u.email === (staffMember.dialpadEmail || '').toLowerCase() ||
      u.email === (staffMember.qandleEmail || '').toLowerCase() ||
      u.email === (staffMember.recruitlyEmail || '').toLowerCase()
    ));
    if (match) return match;

    // 2. Exact full name match
    match = userList.find(u => u.name && u.name.toLowerCase().replace(/\s+/g, ' ').trim() === staffName);
    if (match) return match;

    // 3. First + last name tokens match
    if (staffFirst && staffLast && staffFirst !== staffLast) {
      match = userList.find(u => {
        const uName = (u.name || '').toLowerCase();
        return uName.includes(staffFirst) && uName.includes(staffLast);
      });
      if (match) return match;
    }

    // 4. Dot or initial format email match (e.g. a.herzenberg or alex.herzenberg)
    if (staffLast) {
      match = userList.find(u => {
        const uEmail = (u.email || '').toLowerCase();
        return uEmail.includes(staffLast) && (staffFirst ? (uEmail.startsWith(staffFirst.charAt(0)) || uEmail.includes(staffFirst)) : true);
      });
      if (match) return match;
    }

    return null;
  };

  const fetchProviderUsers = async (forceRefresh = false) => {
    setLoadingProviders(true);
    try {
      let recruitlyApiKey = '';
      let dialpadApiKey = '';
      if (companies && Array.isArray(companies)) {
        companies.forEach(c => {
          if (c.recruitlyApiKey && (!recruitlyApiKey || c.name?.toLowerCase().includes('humres'))) {
            recruitlyApiKey = c.recruitlyApiKey;
          }
          if (c.dialpadApiKey && !dialpadApiKey) {
            dialpadApiKey = c.dialpadApiKey;
          }
        });
      }

      const knownDialpadUsers = (staff || [])
        .filter(s => s.status !== 'exited')
        .map(s => {
          const email = s.dialpadEmail || s.businessEmail || '';
          return email ? { name: s.fullName, email: email.toLowerCase() } : null;
        })
        .filter(Boolean);

      const url = `/api/provider-users${forceRefresh ? '?refresh=true' : ''}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recruitlyApiKey,
          dialpadApiKey,
          knownDialpadUsers
        })
      });

      if (res.ok) {
        const data = await res.json();
        setProviderUsers({
          qandle: Array.isArray(data.qandle) ? data.qandle : [],
          dialpad: Array.isArray(data.dialpad) ? data.dialpad : [],
          recruitly: Array.isArray(data.recruitly) ? data.recruitly : []
        });
        setProvidersLastRefreshed(data.cachedAt ? new Date(data.cachedAt) : new Date());
        if (forceRefresh) {
          onShowToast?.(`Refreshed provider users: ${data.qandle?.length || 0} Qandle, ${data.dialpad?.length || 0} Dialpad, ${data.recruitly?.length || 0} Recruitly`, 'success');
        }
      }
    } catch (err) {
      console.error('Error fetching provider users:', err);
      if (forceRefresh) {
        onShowToast?.('Failed to sync latest provider users', 'error');
      }
    } finally {
      setLoadingProviders(false);
    }
  };

  // Auto-fetch provider users when switching to mapping tab
  useEffect(() => {
    if (activeSubTab === 'mapping' && providerUsers.qandle.length === 0 && !loadingProviders) {
      fetchProviderUsers(false);
    }
  }, [activeSubTab]);

  // Bulk Auto-Suggest & Map
  const handleAutoMapAllUnmapped = async () => {
    const unmappedStaff = (staff || []).filter(s => s.status !== 'exited' && (!s.qandleEmail || !s.dialpadEmail || !s.recruitlyEmail));
    if (unmappedStaff.length === 0) {
      onShowToast?.('All active recruiters are already mapped!', 'info');
      return;
    }

    let updatedCount = 0;
    try {
      for (const s of unmappedStaff) {
        let changed = false;
        let qEmail = s.qandleEmail || '';
        let dEmail = s.dialpadEmail || '';
        let rEmail = s.recruitlyEmail || '';

        if (!qEmail) {
          const match = findSuggestedProviderUser(s, providerUsers.qandle);
          if (match) { qEmail = match.email; changed = true; }
        }
        if (!dEmail) {
          const match = findSuggestedProviderUser(s, providerUsers.dialpad);
          if (match) { dEmail = match.email; changed = true; }
        }
        if (!rEmail) {
          const match = findSuggestedProviderUser(s, providerUsers.recruitly);
          if (match) { rEmail = match.email; changed = true; }
        }

        if (changed) {
          const updated = {
            ...s,
            qandleEmail: qEmail,
            dialpadEmail: dEmail,
            recruitlyEmail: rEmail
          };
          await useBoundStore.getState().updateStaff(updated);
          updatedCount++;
        }
      }

      if (updatedCount > 0) {
        onShowToast?.(`Auto-mapped ${updatedCount} recruiters based on provider rosters!`, 'success');
      } else {
        onShowToast?.('No confident matches found for remaining unmapped recruiters.', 'info');
      }
    } catch (err) {
      console.error('Error auto-mapping recruiters:', err);
      onShowToast?.('Failed to auto-map recruiters', 'error');
    }
  };

  // KPI Targets edit states
  const [editingTargetsStaffId, setEditingTargetsStaffId] = useState(null);
  const [targetCalls, setTargetCalls] = useState(0);
  const [targetTalkTimeMin, setTargetTalkTimeMin] = useState(0);
  const [targetCvsSent, setTargetCvsSent] = useState(0);
  const [targetSpeculativeCvs, setTargetSpeculativeCvs] = useState(0);
  const [targetOpportunities, setTargetOpportunities] = useState(0);
  const [targetJobsTaken, setTargetJobsTaken] = useState(0);
  const [targetInterviews, setTargetInterviews] = useState(0);
  const [targetPlacements, setTargetPlacements] = useState(0);
  const [targetPlacementValue, setTargetPlacementValue] = useState(0);

  // Recruiter Comparison Bench states
  const [compareRecruiterA, setCompareRecruiterA] = useState('');
  const [compareRecruiterB, setCompareRecruiterB] = useState('');
  const [compareRecruiterC, setCompareRecruiterC] = useState('');

  const handleOpenTargetsEditor = (s) => {
    setEditingTargetsStaffId(s.id);
    const targets = s.kpiTargets || {};
    setTargetCalls(targets.calls || 40);
    setTargetTalkTimeMin(targets.talkTimeMin || 60);
    setTargetCvsSent(targets.cvsSent || 5);
    setTargetSpeculativeCvs(targets.speculativeCvs || 2);
    setTargetOpportunities(targets.opportunities || 0);
    setTargetJobsTaken(targets.jobsTaken || 1);
    setTargetInterviews(targets.interviews || 2);
    setTargetPlacements(targets.placements || 4);
    setTargetPlacementValue(targets.placementValue || 15000);
  };

  const handleSaveTargets = async () => {
    try {
      if (editingTargetsStaffId === 'bulk') {
        if (selectedStaffIds.length === 0) return;
        
        for (const staffId of selectedStaffIds) {
          const staffMember = staff.find(s => s.id === staffId);
          if (!staffMember) continue;
          
          const updated = {
            ...staffMember,
            kpiTargets: {
              calls: Number(targetCalls || 0),
              talkTimeMin: Number(targetTalkTimeMin || 0),
              cvsSent: Number(targetCvsSent || 0),
              speculativeCvs: Number(targetSpeculativeCvs || 0),
              opportunities: Number(targetOpportunities || 0),
              jobsTaken: Number(targetJobsTaken || 0),
              interviews: Number(targetInterviews || 0),
              placements: Number(targetPlacements || 0),
              placementValue: Number(targetPlacementValue || 0)
            }
          };
          await useBoundStore.getState().updateStaff(updated);
        }
        
        onShowToast?.(`KPI targets updated for ${selectedStaffIds.length} recruiters`, 'success');
        setSelectedStaffIds([]); // Clear selection
      } else {
        const staffMember = staff.find(s => s.id === editingTargetsStaffId);
        if (!staffMember) return;

        const updated = {
          ...staffMember,
          kpiTargets: {
            calls: Number(targetCalls || 0),
            talkTimeMin: Number(targetTalkTimeMin || 0),
            cvsSent: Number(targetCvsSent || 0),
            speculativeCvs: Number(targetSpeculativeCvs || 0),
            opportunities: Number(targetOpportunities || 0),
            jobsTaken: Number(targetJobsTaken || 0),
            interviews: Number(targetInterviews || 0),
            placements: Number(targetPlacements || 0),
            placementValue: Number(targetPlacementValue || 0)
          }
        };

        await useBoundStore.getState().updateStaff(updated);
        onShowToast?.(`KPI targets updated for ${staffMember.fullName}`, 'success');
      }
      setEditingTargetsStaffId(null);
    } catch (e) {
      console.error('Error saving KPI targets:', e);
      onShowToast?.('Failed to save KPI targets', 'error');
    }
  };

  // Action to save recruiter matching aliases to Firestore via Zustand store
  const handleSaveAliases = async (staffId) => {
    try {
      const staffMember = staff.find(s => s.id === staffId);
      if (!staffMember) return;

      const updated = {
        ...staffMember,
        additionalEmails: editingAliases.trim(),
        qandleEmail: editingQandleEmail.trim().toLowerCase(),
        dialpadEmail: editingDialpadEmail.trim().toLowerCase(),
        recruitlyEmail: editingRecruitlyEmail.trim().toLowerCase(),
        timezone: editingTimezone,
        workHoursStart: editingWorkHoursStart,
        workHoursEnd: editingWorkHoursEnd
      };

      await useBoundStore.getState().updateStaff(updated);
      onShowToast?.(`Integration mappings and shift settings updated for ${staffMember.fullName}`, 'success');
      setEditingStaffId(null);
    } catch (e) {
      console.error('Error updating matching mappings:', e);
      onShowToast?.('Failed to update matching mappings', 'error');
    }
  };

  const handleBulkSaveShifts = async () => {
    if (selectedMappingStaffIds.length === 0) return;
    try {
      for (const staffId of selectedMappingStaffIds) {
        const staffMember = staff.find(s => s.id === staffId);
        if (staffMember) {
          const updated = {
            ...staffMember,
            timezone: bulkTimezone,
            workHoursStart: bulkWorkHoursStart,
            workHoursEnd: bulkWorkHoursEnd
          };
          await useBoundStore.getState().updateStaff(updated);
        }
      }
      onShowToast?.(`Updated timezone and work hours for ${selectedMappingStaffIds.length} recruiters`, 'success');
      setSelectedMappingStaffIds([]);
      setIsBulkEditingMapping(false);
    } catch (err) {
      console.error("Error bulk updating shifts:", err);
      onShowToast?.("Failed to bulk update timezone and work hours", "error");
    }
  };


  // 1. Time filter states
  const [timeRange, setTimeRange] = useState('this_month'); // today, this_week, this_month, ytd, custom
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');

  // 2. Filter states based on RBAC
  const userRole = currentUser?.permissions?.role || 'recruiter';
  const userDept = currentUser?.department || '';
  
  // Set default view depending on permissions (supports multi-select of departments)
  const [selectedDepts, setSelectedDepts] = useState(
    (userRole === 'admin' || currentUser?.permissions?.dataScope === 'all') 
      ? ['all'] 
      : (userDept ? [userDept] : ['all'])
  );

  const isAllDepts = useMemo(() => {
    return !selectedDepts || selectedDepts.length === 0 || selectedDepts.includes('all');
  }, [selectedDepts]);

  const selectedDept = useMemo(() => {
    if (isAllDepts) return 'all';
    if (selectedDepts.length === 1) return selectedDepts[0];
    return 'multiple';
  }, [isAllDepts, selectedDepts]);
  const [selectedStaffId, setSelectedStaffId] = useState(
    userRole === 'recruiter' ? currentUser.id : 'all'
  );
  const [selectedCompanyIds, setSelectedCompanyIds] = useState(['all']);

  const isAllCompanies = useMemo(() => {
    return !selectedCompanyIds || selectedCompanyIds.length === 0 || selectedCompanyIds.includes('all');
  }, [selectedCompanyIds]);

  const selectedCompanyId = useMemo(() => {
    if (isAllCompanies) return 'all';
    if (selectedCompanyIds.length === 1) return selectedCompanyIds[0];
    return 'multiple';
  }, [isAllCompanies, selectedCompanyIds]);

  // Overview / Daily Activity tab date range states
  const [overviewTimeRange, setOverviewTimeRange] = useState('today');
  const [overviewCustomStartDate, setOverviewCustomStartDate] = useState('');
  const [overviewCustomEndDate, setOverviewCustomEndDate] = useState('');
  const [isQuotaExceeded, setIsQuotaExceeded] = useState(false);
  const [isSyncingAll, setIsSyncingAll] = useState(false);

  const handleManualSync = async () => {
    setIsSyncingAll(true);
    try {
      const secret = 'qandle-talent-kpi-hub-key-2026';
      const [dialpadRes, qandleRes] = await Promise.allSettled([
        fetch(`/api/dialpad/sync-recent-calls?secret=${secret}`).then(r => r.json()),
        fetch(`/api/qandle/sync?secret=${secret}`).then(r => r.json())
      ]);
      
      let msg = '';
      if (dialpadRes.status === 'fulfilled' && dialpadRes.value) {
        if (dialpadRes.value.quotaExceeded || (dialpadRes.value.error && String(dialpadRes.value.error).includes('RESOURCE_EXHAUSTED'))) {
          setIsQuotaExceeded(true);
          msg = 'Firestore quota exceeded';
        } else {
          msg = dialpadRes.value.message || 'Dialpad synchronized';
        }
      }
      
      setPollTrigger(p => p + 1);
      if (msg) {
        onShowToast?.(msg, msg.includes('quota') ? 'error' : 'success');
      } else {
        onShowToast?.('Sync requested', 'info');
      }
    } catch (err) {
      console.error('Manual sync failed:', err);
      onShowToast?.('Sync failed: ' + (err.message || 'Unknown error'), 'error');
    } finally {
      setIsSyncingAll(false);
    }
  };

  const [isClassifyingCalls, setIsClassifyingCalls] = useState(false);
  const handleClassifyCalls = async () => {
    setIsClassifyingCalls(true);
    try {
      const res = await fetch('/api/crm-lookup?action=batch_classify&limit=50', { method: 'POST' });
      const data = await res.json();
      if (data && data.success) {
        onShowToast?.(`Classified ${data.processed} calls (${data.crmMatches} CRM matches [ca-/ct-/cy-], ${data.aiClassified} AI Transcripts)`, 'success');
        setPollTrigger(p => p + 1);
      } else {
        onShowToast?.(data.error || 'Failed to classify calls', 'error');
      }
    } catch (err) {
      console.error('Call classification failed:', err);
      onShowToast?.('Classification failed: ' + (err.message || 'Unknown error'), 'error');
    } finally {
      setIsClassifyingCalls(false);
    }
  };

  // Continuous Automatic Background Classifier (Ongoing without requiring manual button clicks)
  const isAutoClassifyingRef = useRef(false);
  const lastAutoClassifyTimeRef = useRef(0);

  useEffect(() => {
    if (!hasRealCalls || !liveCalls || liveCalls.length === 0) return;
    
    // Detect calls in the current window that lack targetType or classificationSource
    const unclassified = liveCalls.filter(c => !c.targetType || !c.classificationSource);
    if (unclassified.length === 0) return;

    const now = Date.now();
    // Throttle to at most once every 15 seconds to avoid flooding
    if (now - lastAutoClassifyTimeRef.current < 15000 || isAutoClassifyingRef.current) return;

    isAutoClassifyingRef.current = true;
    lastAutoClassifyTimeRef.current = now;

    console.log(`[Auto-Classifier] Detected ${unclassified.length} unclassified calls. Auto-classifying behind the scenes...`);
    
    fetch('/api/crm-lookup?action=batch_classify&limit=50', { method: 'POST' })
      .then(res => res.json())
      .then(data => {
        if (data && data.success && data.processed > 0) {
          console.log(`[Auto-Classifier] Successfully classified ${data.processed} calls behind scenes.`);
          setTimeout(() => {
            setPollTrigger(p => p + 1);
          }, 1500);
        }
      })
      .catch(err => {
        console.warn('[Auto-Classifier] Background classify error:', err);
      })
      .finally(() => {
        isAutoClassifyingRef.current = false;
      });
  }, [liveCalls, hasRealCalls]);

  const [isExportingOneDrive, setIsExportingOneDrive] = useState(false);
  const handleExportPaulTranscriptsToOneDrive = async () => {
    setIsExportingOneDrive(true);
    try {
      onShowToast?.("Syncing Paul Seth's 10-day transcripts to OneDrive...", "info");
      let offset = 0;
      let totalUploaded = 0;
      let totalProcessed = 0;
      let hasMore = true;
      let pass = 0;

      while (hasMore && pass < 10) {
        pass++;
        const res = await fetch(`/api/dialpad/export-paul-transcripts?days=10&limit=25&offset=${offset}`);
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || `HTTP error ${res.status}`);
        }
        const data = await res.json();
        totalUploaded += (data.uploaded || 0);
        totalProcessed += (data.processed || 0);

        if (data.hasMore && data.nextOffset) {
          offset = data.nextOffset;
        } else {
          hasMore = false;
        }
      }

      onShowToast?.(`Transcripts synced to Paul Seth's OneDrive! (${totalUploaded} files uploaded into /Transcripts)`, "success");
      setPollTrigger(p => p + 1);
    } catch (err) {
      console.error("Export to OneDrive failed:", err);
      onShowToast?.("OneDrive export error: " + (err.message || 'Unknown'), "error");
    } finally {
      setIsExportingOneDrive(false);
    }
  };

  const handleDrillDown = (staffId, category, isPerformance = false) => {
    // 1. Copy active date filter to call logs date filter
    if (isPerformance) {
      setCallsTimeRange(timeRange);
      if (timeRange === 'custom') {
        setCallsCustomStartDate(customStartDate);
        setCallsCustomEndDate(customEndDate);
      }
    } else {
      setCallsTimeRange(overviewTimeRange === 'day_before' ? 'custom' : overviewTimeRange);
      if (overviewTimeRange === 'day_before') {
        const today = new Date();
        today.setDate(today.getDate() - 2);
        const year = today.getFullYear();
        const month = String(today.getMonth() + 1).padStart(2, '0');
        const day = String(today.getDate()).padStart(2, '0');
        const dayBeforeStr = `${year}-${month}-${day}`;
        setCallsCustomStartDate(dayBeforeStr);
        setCallsCustomEndDate(dayBeforeStr);
      } else if (overviewTimeRange === 'custom') {
        setCallsCustomStartDate(overviewCustomStartDate);
        setCallsCustomEndDate(overviewCustomEndDate);
      }
    }
    
    // 2. Select recruiter (only if not restricted to recruiter role)
    if (userRole !== 'recruiter') {
      setSelectedStaffId(staffId);
    }
    
    // 3. Clear text search query
    setCallLogsSearch('');
    
    // 4. Set category sub-filter
    setCallLogsSubFilter(category);
    
    // 5. Reset page count
    setCallLogsPage(1);
    
    // 6. Switch to Calls sub-tab
    setActiveSubTab('calls');
  };

  const handleCellClick = async (staffId, staffName, category, isPerformance = false) => {
    // 1. Overview tab: Instant in-memory drill-down using displayCallsList
    if (!isPerformance) {
      let dateText = '';
      if (overviewTimeRange === 'today') {
        dateText = 'Today';
      } else if (overviewTimeRange === 'yesterday') {
        dateText = 'Yesterday';
      } else if (overviewTimeRange === 'day_before') {
        dateText = 'Day Before Yesterday';
      } else if (overviewTimeRange === 'this_prediction_week') {
        dateText = 'This Week (Fri-Thu)';
      } else if (overviewTimeRange === 'prev_prediction_week') {
        dateText = 'Prev Week (Fri-Thu)';
      } else if (overviewTimeRange === 'custom') {
        dateText = `${overviewCustomStartDate || overviewDateRangeWindow.start} to ${overviewCustomEndDate || overviewDateRangeWindow.end}`;
      } else {
        dateText = `${overviewDateRangeWindow.start} to ${overviewDateRangeWindow.end}`;
      }

      // Filter directly from displayCallsList (already grouped into conversations and filtered by active window)
      const recruiterCalls = (displayCallsList || []).filter(call => call.staffId === staffId);

      const filtered = recruiterCalls.filter(call => {
        if (category === 'connected') {
          if (call.duration <= 0 && !call.connected) return false;
        } else if (category === 'client') {
          if (call.duration <= 0 && !call.connected) return false;
          const target = call.targetType || (call.crmType === 'CANDIDATE' ? 'Candidate' : (call.crmType ? 'Client' : (call.direction === 'Inbound' ? 'Client' : 'Candidate')));
          if (target !== 'Client') return false;
        } else if (category === 'candidate') {
          if (call.duration <= 0 && !call.connected) return false;
          const target = call.targetType || (call.crmType === 'CANDIDATE' ? 'Candidate' : (call.crmType ? 'Client' : (call.direction === 'Inbound' ? 'Client' : 'Candidate')));
          if (target !== 'Candidate') return false;
        } else if (category === 'over5m') {
          if (call.duration < 300) return false;
        } else if (category === 'over10m') {
          if (call.duration < 600) return false;
        } else if (category === 'callback') {
          const isCB = call.isCallback || 
                       (call.disposition || '').toLowerCase().includes('callback') || 
                       (call.disposition || '').toLowerCase().includes('cb');
          if (!isCB) return false;
        } else if (category === 'alpha') {
          const isAlpha = call.isAlpha || 
                          (call.disposition || '').toLowerCase().includes('alpha') || 
                          (call.recapSummary || '').toLowerCase().includes('opportunity') || 
                          (call.recapSummary || '').toLowerCase().includes('alpha');
          if (!isAlpha) return false;
        }
        return true;
      });

      filtered.sort((a, b) => `${b.date}T${b.time}`.localeCompare(`${a.date}T${a.time}`));

      setDrillDownModal({
        staffName,
        category,
        dateText,
        calls: filtered,
        isLoading: false
      });
      return;
    }

    // 2. Performance tab: Determine date window and retrieve calls
    let start = dateRangeWindow?.start || new Date().toISOString().substring(0, 10);
    let end = dateRangeWindow?.end || new Date().toISOString().substring(0, 10);
    let dateText = '';
    if (timeRange === 'today') {
      dateText = 'Today';
    } else if (timeRange === 'this_week') {
      dateText = 'This Week';
    } else if (timeRange === 'this_month') {
      dateText = 'This Month';
    } else if (timeRange === 'ytd') {
      dateText = 'Year To Date';
    } else {
      dateText = `${start} to ${end}`;
    }

    // Fast-path: If displayCallsList already covers this date window
    if (effectiveCallsWindow?.start <= start && effectiveCallsWindow?.end >= end && (displayCallsList || []).length > 0) {
      const recruiterCalls = displayCallsList.filter(call => {
        if (call.staffId !== staffId) return false;
        if (category === 'connected') return call.duration > 0 || call.connected === true;
        if (category === 'client') {
          if (call.duration <= 0 && !call.connected) return false;
          const target = call.targetType || (call.crmType === 'CANDIDATE' ? 'Candidate' : (call.crmType ? 'Client' : (call.direction === 'Inbound' ? 'Client' : 'Candidate')));
          return target === 'Client';
        }
        if (category === 'candidate') {
          if (call.duration <= 0 && !call.connected) return false;
          const target = call.targetType || (call.crmType === 'CANDIDATE' ? 'Candidate' : (call.crmType ? 'Client' : (call.direction === 'Inbound' ? 'Client' : 'Candidate')));
          return target === 'Candidate';
        }
        if (category === 'over5m') return call.duration >= 300;
        if (category === 'over10m') return call.duration >= 600;
        return true;
      });

      recruiterCalls.sort((a, b) => `${b.date}T${b.time}`.localeCompare(`${a.date}T${a.time}`));

      setDrillDownModal({
        staffName,
        category,
        dateText,
        calls: recruiterCalls,
        isLoading: false
      });
      return;
    }

    // Fallback: Query database with strict date boundaries
    setDrillDownModal({
      staffName,
      category,
      dateText,
      calls: [],
      isLoading: true
    });
    try {
      const q = query(
        collection(db, 'dialpad_calls'),
        where('handlerId', '==', staffId)
      );
      
      const snap = await getDocs(q);
      const rawCalls = [];
      snap.forEach(d => {
        const callData = d.data();
        const dStr = (callData.dateStarted || callData.date || '').substring(0, 10);
        if (dStr >= start && dStr <= end) {
          rawCalls.push({ id: d.id, ...callData });
        }
      });

      const formatted = rawCalls.map(call => {
        let dateVal = '';
        let timeVal = '';
        if (call.dateStarted) {
          let dateObj = null;
          if (typeof call.dateStarted === 'string') {
            dateObj = new Date(call.dateStarted);
          } else if (typeof call.dateStarted === 'number') {
            const ms = call.dateStarted < 9999999999 ? call.dateStarted * 1000 : call.dateStarted;
            dateObj = new Date(ms);
          } else if (call.dateStarted.seconds) {
            dateObj = new Date(call.dateStarted.seconds * 1000);
          } else if (call.dateStarted instanceof Date) {
            dateObj = call.dateStarted;
          }

          if (dateObj && !isNaN(dateObj.getTime())) {
            try {
              dateVal = CA_FORMATTER.format(dateObj);
              timeVal = GB_FORMATTER.format(dateObj);
            } catch (errFormat) {
              const year = dateObj.getFullYear();
              const month = String(dateObj.getMonth() + 1).padStart(2, '0');
              const day = String(dateObj.getDate()).padStart(2, '0');
              dateVal = `${year}-${month}-${day}`;
              
              const hours = String(dateObj.getHours()).padStart(2, '0');
              const minutes = String(dateObj.getMinutes()).padStart(2, '0');
              const seconds = String(dateObj.getSeconds()).padStart(2, '0');
              timeVal = `${hours}:${minutes}:${seconds}`;
            }
          }
        }

        const targetTypeVal = call.targetType 
          ? (call.targetType.toLowerCase().includes('cand') ? 'Candidate' : 'Client')
          : '';

        return {
          id: call.id || call.conversationId,
          staffId: call.handlerId,
          staffName: call.handlerName,
          department: call.department || '',
          direction: call.direction === 'inbound' ? 'Inbound' : 'Outbound',
          date: dateVal,
          time: timeVal,
          targetName: call.crmName || call.externalName || call.externalNumber || 'Unknown',
          targetType: targetTypeVal,
          classificationSource: call.classificationSource || '',
          crmId: call.crmId || '',
          crmRef: call.crmRef || '',
          crmName: call.crmName || '',
          crmType: call.crmType || '',
          crmCompany: call.crmCompany || '',
          aiReason: call.aiClassificationReason || '',
          duration: call.durationSeconds || 0,
          hasRecording: call.wasRecorded,
          recordingUrl: call.recordingUrl,
          transcript: call.transcript || 'No transcript generated yet.',
          disposition: call.disposition || '',
          recapSummary: call.recapSummary || '',
          recapOutcome: call.recapOutcome || '',
          externalNumber: call.externalNumber || '',
          masterCallId: call.masterCallId || '',
          entryPointCallId: call.entryPointCallId || '',
          conversationId: call.conversationId || '',
          isAlpha: Boolean(call.isAlpha),
          alphaType: call.alphaType || '',
          alphaDetails: call.alphaDetails || '',
          isCallback: Boolean(call.isCallback),
          callbackTimeframe: call.callbackTimeframe || '',
          callbackDetails: call.callbackDetails || ''
        };
      });

      // Deduplicate call legs
      const groups = [];
      const idToGroupMap = new Map();
      for (const call of formatted) {
        let matchedGroup = null;
        if (call.masterCallId && idToGroupMap.has(call.masterCallId)) {
          matchedGroup = idToGroupMap.get(call.masterCallId);
        } else if (call.entryPointCallId && idToGroupMap.has(call.entryPointCallId)) {
          matchedGroup = idToGroupMap.get(call.entryPointCallId);
        } else {
          const cid = call.conversationId || call.id;
          if (cid && idToGroupMap.has(cid)) {
            matchedGroup = idToGroupMap.get(cid);
          }
        }

        if (matchedGroup) {
          const cid = call.conversationId || call.id;
          if (cid) idToGroupMap.set(cid, matchedGroup);
          if (call.masterCallId) idToGroupMap.set(call.masterCallId, matchedGroup);
          if (call.entryPointCallId) idToGroupMap.set(call.entryPointCallId, matchedGroup);
          matchedGroup.legs.push(call);
        } else {
          const cid = call.conversationId || call.id;
          const newGroup = {
            legs: [call]
          };
          if (cid) idToGroupMap.set(cid, newGroup);
          if (call.masterCallId) idToGroupMap.set(call.masterCallId, newGroup);
          if (call.entryPointCallId) idToGroupMap.set(call.entryPointCallId, newGroup);
          groups.push(newGroup);
        }
      }

      const deduplicated = groups.map(group => {
        group.legs.sort((a, b) => {
          const hasPhoneA = !!a.externalNumber;
          const hasPhoneB = !!b.externalNumber;
          if (hasPhoneA !== hasPhoneB) return hasPhoneA ? -1 : 1;
          return Number(b.duration || 0) - Number(a.duration || 0);
        });
        const primary = group.legs[0];
        const duration = Math.max(...group.legs.map(l => Number(l.duration || 0)));
        const connected = group.legs.some(l => l.connected === true);
        const isAlpha = group.legs.some(l => l.isAlpha);
        const alphaLeg = group.legs.find(l => l.isAlpha);
        const isCallback = group.legs.some(l => l.isCallback);
        const cbLeg = group.legs.find(l => l.isCallback);
        return {
          ...primary,
          duration,
          connected,
          isAlpha,
          alphaType: alphaLeg ? alphaLeg.alphaType : primary.alphaType,
          alphaDetails: alphaLeg ? alphaLeg.alphaDetails : primary.alphaDetails,
          isCallback,
          callbackTimeframe: cbLeg ? cbLeg.callbackTimeframe : primary.callbackTimeframe,
          callbackDetails: cbLeg ? cbLeg.callbackDetails : primary.callbackDetails
        };
      });

      const filtered = deduplicated.filter(call => {
        if (category === 'connected') {
          if (call.duration <= 0 && !call.connected) return false;
        } else if (category === 'client') {
          if (call.duration <= 0 && !call.connected) return false;
          const target = call.targetType || (call.crmType === 'CANDIDATE' ? 'Candidate' : (call.crmType ? 'Client' : (call.direction === 'Inbound' ? 'Client' : 'Candidate')));
          if (target !== 'Client') return false;
        } else if (category === 'candidate') {
          if (call.duration <= 0 && !call.connected) return false;
          const target = call.targetType || (call.crmType === 'CANDIDATE' ? 'Candidate' : (call.crmType ? 'Client' : (call.direction === 'Inbound' ? 'Client' : 'Candidate')));
          if (target !== 'Candidate') return false;
        } else if (category === 'over5m') {
          if (call.duration < 300) return false;
        } else if (category === 'over10m') {
          if (call.duration < 600) return false;
        } else if (category === 'callback') {
          const isCB = call.isCallback || 
                       (call.disposition || '').toLowerCase().includes('callback') || 
                       (call.disposition || '').toLowerCase().includes('cb');
          if (!isCB) return false;
        } else if (category === 'alpha') {
          const isAlpha = call.isAlpha || 
                          (call.disposition || '').toLowerCase().includes('alpha') || 
                          (call.recapSummary || '').toLowerCase().includes('opportunity') || 
                          (call.recapSummary || '').toLowerCase().includes('alpha');
          if (!isAlpha) return false;
        }
        return true;
      });

      filtered.sort((a, b) => `${b.date}T${b.time}`.localeCompare(`${a.date}T${a.time}`));

      setDrillDownModal({
        staffName,
        category,
        dateText,
        calls: filtered,
        isLoading: false
      });

    } catch (e) {
      console.error(e);
      setDrillDownModal(prev => prev ? { ...prev, isLoading: false } : null);
      onShowToast?.('Failed to fetch call details', 'error');
    }
  };

  const renderClickableCount = (val, staffId, staffName, category, color = 'var(--text-primary)') => {
    if (!val || val === 0) return <span style={{ color: 'var(--text-muted)' }}>0</span>;
    return (
      <button
        onClick={() => handleCellClick(staffId, staffName, category, false)}
        style={{
          background: 'none',
          border: 'none',
          color: color,
          fontWeight: 600,
          cursor: 'pointer',
          padding: 0,
          textDecoration: 'underline',
          display: 'inline-block'
        }}
        title={`View logs for these ${val} calls`}
      >
        {val}
      </button>
    );
  };

  const renderClickableCountPerf = (val, staffId, staffName, category, color = 'var(--text-primary)') => {
    if (!val || val === 0) return <span style={{ color: 'var(--text-muted)' }}>0</span>;
    return (
      <button
        onClick={() => handleCellClick(staffId, staffName, category, true)}
        style={{
          background: 'none',
          border: 'none',
          color: color,
          fontWeight: 600,
          cursor: 'pointer',
          padding: 0,
          textDecoration: 'underline',
          display: 'inline-block'
        }}
        title={`View logs for these ${val} calls`}
      >
        {val}
      </button>
    );
  };

  // 3. Modal details states for call recordings/transcripts
  const [activeCallDetail, setActiveCallDetail] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playProgress, setPlayProgress] = useState(35); // mock percent
  const [isEnriching, setIsEnriching] = useState(false);

  const handleManualEnrichTranscript = async (targetCall, force = true) => {
    if (!targetCall || targetCall.id.startsWith('call-')) return;
    setIsEnriching(true);
    try {
      const qParams = new URLSearchParams({
        callId: targetCall.id,
        conversationId: targetCall.conversationId || targetCall.id,
        primaryCallId: targetCall.primaryCallId || '',
        masterCallId: targetCall.masterCallId || '',
        force: force ? 'true' : 'false'
      });
      const res = await fetch(`/api/dialpad/enrich?${qParams.toString()}`);
      if (!res.ok) throw new Error(`HTTP error ${res.status}`);
      const data = await res.json();

      if (data && data.enriched) {
        const updatedDetail = {
          ...targetCall,
          recordingUrl: data.recordingUrl || targetCall.recordingUrl,
          hasRecording: data.wasRecorded ?? targetCall.hasRecording,
          transcript: data.transcript || targetCall.transcript,
          disposition: data.disposition || targetCall.disposition || '',
          recapSummary: data.recapSummary || targetCall.recapSummary || '',
          recapOutcome: data.recapOutcome || targetCall.recapOutcome || '',
          isAlpha: data.isAlpha ?? targetCall.isAlpha,
          alphaType: data.alphaType || targetCall.alphaType || '',
          alphaDetails: data.alphaDetails || targetCall.alphaDetails || '',
          isCallback: data.isCallback ?? targetCall.isCallback,
          callbackTimeframe: data.callbackTimeframe || targetCall.callbackTimeframe || '',
          callbackDetails: data.callbackDetails || targetCall.callbackDetails || ''
        };
        setActiveCallDetail(updatedDetail);

        // Update liveCalls list
        setLiveCalls(prevCalls =>
          prevCalls.map(c =>
            (c.id === targetCall.id || c.conversationId === targetCall.id)
              ? { ...c, ...data }
              : c
          )
        );

        // Update drillDownModal calls list if open
        setDrillDownModal(prev => {
          if (!prev || !prev.calls) return prev;
          return {
            ...prev,
            calls: prev.calls.map(c =>
              (c.id === targetCall.id || c.conversationId === targetCall.id)
                ? { ...c, ...data }
                : c
            )
          };
        });
      }
    } catch (err) {
      console.error("Failed to enrich call transcript:", err);
      onShowToast?.("Unable to load transcript from Dialpad API", "error");
    } finally {
      setIsEnriching(false);
    }
  };

  useEffect(() => {
    if (!activeCallDetail || activeCallDetail.id.startsWith('call-')) return;
    
    // Check if it's already enriched
    const hasValidTranscript = activeCallDetail.transcript && 
      activeCallDetail.transcript !== 'No transcript generated yet.' && 
      activeCallDetail.transcript !== 'Transcript is empty' &&
      !activeCallDetail.transcript.startsWith('No transcript available');

    const hasPublicRecording = !activeCallDetail.hasRecording || 
      (activeCallDetail.recordingUrl && activeCallDetail.recordingUrl.startsWith('http') && !activeCallDetail.recordingUrl.includes('dialpad.com/blob/'));
    
    if (hasValidTranscript && hasPublicRecording) return; // already enriched!

    let isMounted = true;
    async function enrichCall() {
      setIsEnriching(true);
      try {
        const qParams = new URLSearchParams({
          callId: activeCallDetail.id,
          conversationId: activeCallDetail.conversationId || activeCallDetail.id,
          primaryCallId: activeCallDetail.primaryCallId || '',
          masterCallId: activeCallDetail.masterCallId || ''
        });
        const res = await fetch(`/api/dialpad/enrich?${qParams.toString()}`);
        if (!res.ok) throw new Error(`HTTP error ${res.status}`);
        const data = await res.json();
        
        if (isMounted && data && data.enriched) {
          const updatedDetail = {
            ...activeCallDetail,
            recordingUrl: data.recordingUrl || activeCallDetail.recordingUrl,
            hasRecording: data.wasRecorded ?? activeCallDetail.hasRecording,
            transcript: data.transcript || activeCallDetail.transcript,
            disposition: data.disposition || activeCallDetail.disposition || '',
            recapSummary: data.recapSummary || activeCallDetail.recapSummary || '',
            recapOutcome: data.recapOutcome || activeCallDetail.recapOutcome || '',
            isAlpha: data.isAlpha ?? activeCallDetail.isAlpha,
            alphaType: data.alphaType || activeCallDetail.alphaType || '',
            alphaDetails: data.alphaDetails || activeCallDetail.alphaDetails || '',
            isCallback: data.isCallback ?? activeCallDetail.isCallback,
            callbackTimeframe: data.callbackTimeframe || activeCallDetail.callbackTimeframe || '',
            callbackDetails: data.callbackDetails || activeCallDetail.callbackDetails || '',
            targetType: data.targetType || activeCallDetail.targetType,
            classificationSource: data.classificationSource || activeCallDetail.classificationSource,
            crmId: data.crmId || activeCallDetail.crmId,
            crmRef: data.crmRef || activeCallDetail.crmRef,
            crmName: data.crmName || activeCallDetail.crmName,
            crmType: data.crmType || activeCallDetail.crmType,
            crmCompany: data.crmCompany || activeCallDetail.crmCompany
          };
          setActiveCallDetail(updatedDetail);
          
          // Also update the liveCalls list state so it stays updated in the main table list!
          setLiveCalls(prevCalls => 
            prevCalls.map(c => 
              (c.id === activeCallDetail.id || c.conversationId === activeCallDetail.id)
                ? { ...c, ...data } 
                : c
            )
          );

          // Also update drillDownModal calls list if open
          setDrillDownModal(prev => {
            if (!prev || !prev.calls) return prev;
            return {
              ...prev,
              calls: prev.calls.map(c => 
                (c.id === activeCallDetail.id || c.conversationId === activeCallDetail.id)
                  ? { ...c, ...data }
                  : c
              )
            };
          });
        }
      } catch (err) {
        console.error("Failed to enrich call:", err);
      } finally {
        if (isMounted) setIsEnriching(false);
      }
    }

    enrichCall();

    return () => {
      isMounted = false;
    };
  }, [activeCallDetail?.id]);

  // List of departments from staff
  const departments = useMemo(() => {
    const depts = new Set();
    staff.forEach(s => {
      if (s.department) depts.add(s.department);
    });
    return Array.from(depts);
  }, [staff]);

  // List of staff filtered by selected department and company (if not recruiter)
  const filteredStaffList = useMemo(() => {
    let list = staff;
    if (userRole === 'recruiter') {
      list = staff.filter(s => s.id === currentUser.id);
    } else {
      if (!isAllDepts) {
        list = staff.filter(s => s.department && selectedDepts.includes(s.department));
      }
      if (!isAllCompanies) {
        list = list.filter(s => s.companyId && selectedCompanyIds.includes(s.companyId));
      }
    }
    return list.filter(isStaffDialpadTracked);
  }, [staff, selectedDepts, isAllDepts, selectedCompanyIds, isAllCompanies, userRole, userDept, currentUser.id]);

  // Calculate daily activity date range window for Overview sub-tab (Today, Yesterday, Day Before Yesterday, Custom)
  const overviewDateRangeWindow = useMemo(() => {
    const today = new Date();
    
    const getLondonDateString = (d) => {
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    };

    const todayStr = getLondonDateString(today);
    
    if (overviewTimeRange === 'today') {
      return { start: todayStr, end: todayStr };
    } else if (overviewTimeRange === 'yesterday') {
      const yesterday = new Date(today);
      yesterday.setDate(yesterday.getDate() - 1);
      const yesterdayStr = getLondonDateString(yesterday);
      return { start: yesterdayStr, end: yesterdayStr };
    } else if (overviewTimeRange === 'day_before') {
      const dayBefore = new Date(today);
      dayBefore.setDate(dayBefore.getDate() - 2);
      const dayBeforeStr = getLondonDateString(dayBefore);
      return { start: dayBeforeStr, end: dayBeforeStr };
    } else if (overviewTimeRange === 'this_prediction_week') {
      const day = today.getDay();
      let daysToFriday = day - 5;
      if (daysToFriday < 0) {
        daysToFriday = daysToFriday + 7;
      }
      const friday = new Date(today);
      friday.setDate(today.getDate() - daysToFriday);
      
      const thursday = new Date(friday);
      thursday.setDate(friday.getDate() + 6);
      return {
        start: getLondonDateString(friday),
        end: getLondonDateString(thursday)
      };
    } else if (overviewTimeRange === 'prev_prediction_week') {
      const day = today.getDay();
      let daysToFriday = day - 5;
      if (daysToFriday < 0) {
        daysToFriday = daysToFriday + 7;
      }
      const friday = new Date(today);
      friday.setDate(today.getDate() - daysToFriday - 7);
      
      const thursday = new Date(friday);
      thursday.setDate(friday.getDate() + 6);
      return {
        start: getLondonDateString(friday),
        end: getLondonDateString(thursday)
      };
    } else if (overviewTimeRange === 'custom') {
      return {
        start: overviewCustomStartDate || todayStr,
        end: overviewCustomEndDate || todayStr
      };
    }
    
    return { start: todayStr, end: todayStr };
  }, [overviewTimeRange, overviewCustomStartDate, overviewCustomEndDate]);

  // Calculate date range window based on selected time range
  const dateRangeWindow = useMemo(() => {
    const today = new Date();
    const todayStr = today.toISOString().substring(0, 10);
    
    let start = '';
    let end = todayStr;
    
    if (timeRange === 'today') {
      start = todayStr;
    } else if (timeRange === 'this_week') {
      const day = today.getDay();
      const diff = today.getDate() - day + (day === 0 ? -6 : 1);
      const monday = new Date(today.setDate(diff));
      start = monday.toISOString().substring(0, 10);
    } else if (timeRange === 'this_month') {
      start = `${todayStr.substring(0, 7)}-01`;
    } else if (timeRange === 'ytd') {
      start = `${todayStr.substring(0, 4)}-01-01`;
    } else {
      start = customStartDate || '2026-01-01';
      end = customEndDate || todayStr;
    }
    return { start, end };
  }, [timeRange, customStartDate, customEndDate]);

  // Calculate target multiplier based on number of working days in dateRangeWindow
  const targetMultiplier = useMemo(() => {
    const { start, end } = dateRangeWindow || {};
    if (!start || !end) return 1;
    
    const startDate = new Date(start);
    const endDate = new Date(end);
    
    // Count days in range
    const diffTime = Math.abs(endDate - startDate);
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
    
    // Count only working days (Monday to Friday)
    let workDays = 0;
    let current = new Date(startDate);
    for (let i = 0; i < diffDays; i++) {
      const day = current.getDay();
      if (day !== 0 && day !== 6) { // Exclude Sunday (0) and Saturday (6)
        workDays++;
      }
      current.setDate(current.getDate() + 1);
    }
    
    return Math.max(1, workDays);
  }, [dateRangeWindow]);

  // Helper to render KPI values against custom targets
  const renderMetricWithTarget = (actual, dailyTarget, multiplier, isDuration = false, staffId = null, category = null, staffName = '') => {
    const target = dailyTarget ? Math.round(dailyTarget * multiplier) : 0;
    
    let formattedActual = isDuration ? formatDuration(actual) : actual;
    let formattedTarget = isDuration ? formatDuration(target * 60) : target; // target talk time is in minutes
    
    const isClickable = staffId && category && actual > 0;
    
    const actualElement = isClickable ? (
      <button
        onClick={() => handleCellClick(staffId, staffName, category, true)}
        style={{
          background: 'none',
          border: 'none',
          color: 'var(--primary)',
          fontWeight: 700,
          fontSize: '13px',
          cursor: 'pointer',
          padding: 0,
          textDecoration: 'underline',
          display: 'inline-block'
        }}
        title="View logs for these calls"
      >
        {formattedActual}
      </button>
    ) : (
      <span style={{ fontWeight: 700, fontSize: '13px', color: 'var(--text-primary)' }}>{formattedActual}</span>
    );

    if (!target) {
      return (
        <div style={{ textAlign: 'center' }}>
          {actualElement}
        </div>
      );
    }
    
    const targetValueToCompare = isDuration ? target * 60 : target;
    const pct = Math.round((actual / (targetValueToCompare || 1)) * 100);
    
    let color = 'var(--text-secondary)';
    let bgColor = 'rgba(107, 114, 128, 0.1)';
    if (pct >= 100) {
      color = 'var(--success)';
      bgColor = 'rgba(16, 185, 129, 0.1)';
    } else if (pct >= 70) {
      color = 'var(--warning)';
      bgColor = 'rgba(245, 158, 11, 0.1)';
    } else {
      color = '#ef4444'; // Red
      bgColor = 'rgba(239, 68, 68, 0.1)';
    }
    
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          {actualElement}
          <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>/ {formattedTarget}</span>
        </div>
        <span style={{
          padding: '1px 5px',
          borderRadius: '4px',
          backgroundColor: bgColor,
          color: color,
          fontSize: '9px',
          fontWeight: 700
        }}>
          {pct}%
        </span>
      </div>
    );
  };

  // Calculate date range window specifically for the Dialpad Calls Tab
  const callsDateRangeWindow = useMemo(() => {
    const today = new Date();
    const todayStr = today.toISOString().substring(0, 10);
    
    let start = '';
    let end = todayStr;
    
    if (callsTimeRange === 'today') {
      start = todayStr;
    } else if (callsTimeRange === 'yesterday') {
      const yesterday = new Date();
      yesterday.setDate(today.getDate() - 1);
      const yesterdayStr = yesterday.toISOString().substring(0, 10);
      start = yesterdayStr;
      end = yesterdayStr;
    } else if (callsTimeRange === 'this_week') {
      const day = today.getDay();
      const diff = today.getDate() - day + (day === 0 ? -6 : 1);
      const monday = new Date(today.setDate(diff));
      start = monday.toISOString().substring(0, 10);
    } else if (callsTimeRange === 'this_month') {
      start = `${todayStr.substring(0, 7)}-01`;
    } else {
      start = callsCustomStartDate || '2026-01-01';
      end = callsCustomEndDate || todayStr;
    }
    return { start, end };
  }, [callsTimeRange, callsCustomStartDate, callsCustomEndDate]);

  // Calculate date range window specifically for the Qandle Attendance Tab
  const qandleDateRangeWindow = useMemo(() => {
    const today = new Date();
    const todayStr = today.toISOString().substring(0, 10);
    
    let start = '';
    let end = todayStr;
    
    if (qandleTimeRange === 'today') {
      start = todayStr;
    } else if (qandleTimeRange === 'yesterday') {
      const yesterday = new Date();
      yesterday.setDate(today.getDate() - 1);
      const yesterdayStr = yesterday.toISOString().substring(0, 10);
      start = yesterdayStr;
      end = yesterdayStr;
    } else if (qandleTimeRange === 'this_week') {
      const day = today.getDay();
      const diff = today.getDate() - day + (day === 0 ? -6 : 1);
      const monday = new Date(today.setDate(diff));
      start = monday.toISOString().substring(0, 10);
    } else if (qandleTimeRange === 'this_month') {
      start = `${todayStr.substring(0, 7)}-01`;
    } else {
      start = qandleCustomStartDate || '2026-01-01';
      end = qandleCustomEndDate || todayStr;
    }
    return { start, end };
  }, [qandleTimeRange, qandleCustomStartDate, qandleCustomEndDate]);

  // Calculate effective date range window for Dialpad queries
  const effectiveCallsWindow = useMemo(() => {
    if (activeSubTab === 'overview') {
      return overviewDateRangeWindow;
    }
    return callsDateRangeWindow;
  }, [activeSubTab, overviewDateRangeWindow, callsDateRangeWindow]);

  // Calculate effective date range window for Qandle queries
  const effectiveQandleWindow = useMemo(() => {
    if (activeSubTab === 'overview') {
      return overviewDateRangeWindow;
    }
    return qandleDateRangeWindow;
  }, [activeSubTab, overviewDateRangeWindow, qandleDateRangeWindow]);

  // Calculate date range window specifically for the CRM Activities Tab
  const crmDateRangeWindow = useMemo(() => {
    const today = new Date();
    const todayStr = today.toISOString().substring(0, 10);
    
    let start = '';
    let end = todayStr;
    
    if (crmTimeRange === 'today') {
      start = todayStr;
    } else if (crmTimeRange === 'yesterday') {
      const yesterday = new Date();
      yesterday.setDate(today.getDate() - 1);
      const yesterdayStr = yesterday.toISOString().substring(0, 10);
      start = yesterdayStr;
      end = yesterdayStr;
    } else if (crmTimeRange === 'this_week') {
      const day = today.getDay();
      const diff = today.getDate() - day + (day === 0 ? -6 : 1);
      const monday = new Date(today.setDate(diff));
      start = monday.toISOString().substring(0, 10);
    } else if (crmTimeRange === 'this_month') {
      start = `${todayStr.substring(0, 7)}-01`;
    } else {
      start = crmCustomStartDate || '2026-01-01';
      end = crmCustomEndDate || todayStr;
    }
    return { start, end };
  }, [crmTimeRange, crmCustomStartDate, crmCustomEndDate]);

  // Calculate effective date range window for CRM activities queries
  const effectiveCrmWindow = useMemo(() => {
    if (activeSubTab === 'overview') {
      return overviewDateRangeWindow;
    }
    return crmDateRangeWindow;
  }, [activeSubTab, overviewDateRangeWindow, crmDateRangeWindow]);

  // Check if there are any real Dialpad call logs in the database on mount
  useEffect(() => {
    async function checkRealCalls() {
      try {
        const q = query(collection(db, 'dialpad_calls'), limit(1));
        const snap = await getDocs(q);
        if (!snap.empty) {
          setHasRealCalls(true);
        }
      } catch (e) {
        console.error('Error checking for real call logs:', e);
      }
    }
    checkRealCalls();
  }, []);

  // Auto-sync Dialpad and Qandle on dashboard mount (debounced to once every 30 minutes)
  useEffect(() => {
    async function triggerSilentSync() {
      try {
        const lastSyncKey = 'last_silent_sync_timestamp';
        const lastSync = localStorage.getItem(lastSyncKey);
        const now = Date.now();
        
        // Debounce: only sync if last sync was > 30 minutes ago
        if (!lastSync || (now - Number(lastSync)) > 30 * 60 * 1000) {
          console.log('[Sync] Triggering background synchronization for Dialpad and Qandle...');
          localStorage.setItem(lastSyncKey, String(now));
          
          const secret = 'qandle-talent-kpi-hub-key-2026';
          
          // Trigger Dialpad Call Recovery silently
          fetch(`/api/dialpad/sync-recent-calls?secret=${secret}`).catch(e => {
            console.error('[Sync] Silent Dialpad sync error:', e);
          });
          
          // Trigger Qandle Attendance Sync silently
          fetch(`/api/qandle/sync?secret=${secret}`).catch(e => {
            console.error('[Sync] Silent Qandle sync error:', e);
          });
        }
      } catch (err) {
        console.error('[Sync] Silent sync trigger failed:', err);
      }
    }
    triggerSilentSync();
  }, []);

  const [pollTrigger, setPollTrigger] = useState(0);

  // Last Refreshed timestamps
  const [kpiLastRefreshed, setKpiLastRefreshed] = useState(null);
  const [callsLastRefreshed, setCallsLastRefreshed] = useState(null);
  const [qandleLastRefreshed, setQandleLastRefreshed] = useState(null);
  const [crmLastRefreshed, setCrmLastRefreshed] = useState(null);

  // References for tracking window changes
  const lastDateRangeRef = useRef({ start: '', end: '' });
  const lastCallsWindowRef = useRef({ start: '', end: '', staffId: '' });
  const lastQandleWindowRef = useRef({ start: '', end: '' });
  const lastCrmWindowRef = useRef({ start: '', end: '' });
  const activeModalActivityIdRef = useRef(null);


  // Option C: Visibility-Aware Smart Polling every 2 minutes for "Today's" data
  useEffect(() => {
    const interval = setInterval(() => {
      // 1. Check if browser tab is active/visible
      if (document.visibilityState !== 'visible') {
        return;
      }

      // 2. Resolve local today's YYYY-MM-DD
      const d = new Date();
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const todayStr = `${year}-${month}-${day}`;

      // 3. Evaluate if active date range window overlaps with/covers today
      const kpisCoverToday = todayStr >= dateRangeWindow.start && todayStr <= dateRangeWindow.end;
      const callsCoverToday = todayStr >= effectiveCallsWindow.start && todayStr <= effectiveCallsWindow.end;
      const qandleCoversToday = todayStr >= effectiveQandleWindow.start && todayStr <= effectiveQandleWindow.end;

      if (kpisCoverToday || callsCoverToday || qandleCoversToday) {
        console.log(`[Polling] Automatically refreshing active dashboard views for date: ${todayStr}...`);
        setPollTrigger(prev => prev + 1);

        // Auto-refresh Qandle from API if viewing Qandle tab and > 5 mins since last refresh
        if (activeKpiSubTab === 'qandle') {
          const lastQandleAutoSync = Number(sessionStorage.getItem('last_qandle_auto_sync') || 0);
          if (Date.now() - lastQandleAutoSync > 5 * 60 * 1000) {
            sessionStorage.setItem('last_qandle_auto_sync', String(Date.now()));
            fetch('/api/qandle/sync?secret=qandle-talent-kpi-hub-key-2026')
              .then(res => res.json())
              .then(data => {
                if (data && data.recordsWritten > 0) {
                  setPollTrigger(p => p + 1);
                }
              })
              .catch(() => {});
          }
        }
      }
    }, 120000); // 2 minutes (120,000 ms)

    return () => clearInterval(interval);
  }, [
    dateRangeWindow.start, dateRangeWindow.end,
    effectiveCallsWindow.start, effectiveCallsWindow.end,
    effectiveQandleWindow.start, effectiveQandleWindow.end
  ]);

  // Load KPI documents from Firestore collections filtered by active date range (instantly aggregates in millisecond speeds)
  useEffect(() => {
    let isMounted = true;
    async function loadKpiData() {
      const dateChanged = lastDateRangeRef.current.start !== dateRangeWindow.start || lastDateRangeRef.current.end !== dateRangeWindow.end;
      if (kpiDocs.length === 0 || dateChanged) {
        setIsLoading(true);
        lastDateRangeRef.current = { start: dateRangeWindow.start, end: dateRangeWindow.end };
      }

      // 4-second safety timeout to clear the spinner and show cached data
      const safetyTimeout = setTimeout(() => {
        if (isMounted) {
          setIsLoading(false);
        }
      }, 4000);

      try {
        const start = dateRangeWindow.start < overviewDateRangeWindow.start ? dateRangeWindow.start : overviewDateRangeWindow.start;
        const end = dateRangeWindow.end > overviewDateRangeWindow.end ? dateRangeWindow.end : overviewDateRangeWindow.end;
        
        // Fetch Daily aggregates matching the active date range
        const kpiQuery = query(
          collection(db, 'kpiDaily'),
          where('date', '>=', start),
          where('date', '<=', end)
        );

        // Try Cache first (instant response)
        try {
          const cacheSnapshot = await getDocsFromCache(kpiQuery);
          if (cacheSnapshot && !cacheSnapshot.empty) {
            const kpiList = [];
            cacheSnapshot.forEach(doc => {
              kpiList.push({ id: doc.id, ...doc.data() });
            });
            if (isMounted) {
              setKpiDocs(kpiList);
              setIsLoading(false); // Clear spinner instantly
            }
          }
        } catch (cacheErr) {
          console.log('[Cache] KPI Daily cache lookup bypassed/failed:', cacheErr);
        }

        // Fetch from Server in background
        const kpiSnapshot = await getDocsFromServer(kpiQuery);
        if (!isMounted) return;

        const kpiList = [];
        kpiSnapshot.forEach(doc => {
          kpiList.push({ id: doc.id, ...doc.data() });
        });
        setKpiDocs(kpiList);
        setKpiLastRefreshed(new Date().toLocaleTimeString());
      } catch (e) {
        console.error('Error loading KPI data:', e);
        const isQuota = e?.code === 'resource-exhausted' || 
          String(e?.message || '').toLowerCase().includes('quota') || 
          String(e?.message || '').toLowerCase().includes('resource_exhausted');
        if (isQuota) {
          setIsQuotaExceeded(true);
        }
        if (isMounted) {
          onShowToast?.(isQuota ? 'Database daily quota limit reached. Showing offline cached data.' : 'Failed to load call performance data from database', 'error');
        }
      } finally {
        clearTimeout(safetyTimeout);
        if (isMounted) {
          setIsLoading(false);
        }
      }
    }
    loadKpiData();
    return () => {
      isMounted = false;
    };
  }, [dateRangeWindow.start, dateRangeWindow.end, overviewDateRangeWindow.start, overviewDateRangeWindow.end, pollTrigger]);

  // Load Dialpad calls dynamically with real-time updates when effectiveCallsWindow changes
  useEffect(() => {
    let isMounted = true;
    
    async function loadCallsData() {
      const windowChanged = lastCallsWindowRef.current.start !== effectiveCallsWindow.start || 
                            lastCallsWindowRef.current.end !== effectiveCallsWindow.end ||
                            lastCallsWindowRef.current.staffId !== selectedStaffId;
      if (liveCalls.length === 0 || windowChanged) {
        setIsLoadingCalls(true);
        lastCallsWindowRef.current = { start: effectiveCallsWindow.start, end: effectiveCallsWindow.end, staffId: selectedStaffId };
      }

      // 8-second safety timeout
      const safetyTimeout = setTimeout(() => {
        if (isMounted) {
          setIsLoadingCalls(false);
        }
      }, 8000);

      const { start, end } = effectiveCallsWindow;

      try {
        console.log(`[Calls] Querying call history from ${start} to ${end} (staff: ${selectedStaffId})...`);

        if (selectedStaffId !== 'all') {
          // Direct staff query: fetches ALL calls for this recruiter, bypassing the 10,000 company-wide limit
          const staffCallsQuery = query(
            collection(db, 'dialpad_calls'),
            where('handlerId', '==', selectedStaffId)
          );
          const snap = await getDocs(staffCallsQuery);
          const callsList = [];
          snap.forEach(doc => {
            const data = doc.data();
            const d = (data.dateStarted || data.date || '').substring(0, 10);
            if (d >= start && d <= end) {
              callsList.push({ id: doc.id, ...data });
            }
          });
          callsList.sort((a, b) => (b.dateStarted || '').localeCompare(a.dateStarted || ''));
          if (isMounted) {
            setLiveCalls(callsList);
            setCallsLastRefreshed(new Date().toLocaleTimeString());
            setIsLoadingCalls(false);
          }
          return;
        }

        // Multi-staff / company-wide query:
        const startDateObj = new Date(start);
        const endDateObj = new Date(end);
        const diffDays = Math.ceil((endDateObj - startDateObj) / (1000 * 60 * 60 * 24));

        if (diffDays > 10) {
          // Split into sub-windows of 10 days so large periods (e.g. 1 month with 25k calls) never get truncated by Firestore's 10k limit
          const subWindows = [];
          let cur = new Date(startDateObj);
          while (cur <= endDateObj) {
            const curStart = cur.toISOString().split('T')[0];
            const nextDate = new Date(cur);
            nextDate.setDate(nextDate.getDate() + 9);
            const curEnd = (nextDate > endDateObj ? endDateObj : nextDate).toISOString().split('T')[0];
            subWindows.push({ start: curStart, end: curEnd });
            cur.setDate(cur.getDate() + 10);
          }

          const snaps = await Promise.all(subWindows.map(w => {
            const q = query(
              collection(db, 'dialpad_calls'),
              where('dateStarted', '>=', w.start),
              where('dateStarted', '<=', w.end + 'T23:59:59.999Z'),
              limit(10000)
            );
            return getDocs(q);
          }));

          const callsList = [];
          const seenIds = new Set();
          snaps.forEach(snap => {
            snap.forEach(doc => {
              if (!seenIds.has(doc.id)) {
                seenIds.add(doc.id);
                callsList.push({ id: doc.id, ...doc.data() });
              }
            });
          });
          callsList.sort((a, b) => (b.dateStarted || '').localeCompare(a.dateStarted || ''));
          if (isMounted) {
            setLiveCalls(callsList);
            setCallsLastRefreshed(new Date().toLocaleTimeString());
            setIsLoadingCalls(false);
          }
          return;
        }

        // Standard short window (<= 10 days)
        const callsQuery = query(
          collection(db, 'dialpad_calls'),
          where('dateStarted', '>=', start),
          where('dateStarted', '<=', end + 'T23:59:59Z'),
          orderBy('dateStarted', 'desc'),
          limit(10000)
        );

        // Try Cache first (instant response)
        try {
          const cacheSnapshot = await getDocsFromCache(callsQuery);
          if (cacheSnapshot && !cacheSnapshot.empty) {
            const callsList = [];
            cacheSnapshot.forEach(doc => {
              callsList.push({ id: doc.id, ...doc.data() });
            });
            if (isMounted) {
              setLiveCalls(callsList);
              setIsLoadingCalls(false);
            }
          }
        } catch (cacheErr) {
          // Try fallback cache lookup (no orderBy)
          try {
            const callsQueryFallback = query(
              collection(db, 'dialpad_calls'),
              where('dateStarted', '>=', start),
              where('dateStarted', '<=', end + 'T23:59:59Z'),
              limit(10000)
            );
            const cacheFallbackSnapshot = await getDocsFromCache(callsQueryFallback);
            if (cacheFallbackSnapshot && !cacheFallbackSnapshot.empty) {
              const callsList = [];
              cacheFallbackSnapshot.forEach(doc => {
                callsList.push({ id: doc.id, ...doc.data() });
              });
              callsList.sort((a, b) => b.dateStarted.localeCompare(a.dateStarted));
              if (isMounted) {
                setLiveCalls(callsList);
                setIsLoadingCalls(false);
              }
            }
          } catch (e) {}
        }

        // Fetch from Server in background
        const snapshot = await getDocsFromServer(callsQuery);
        if (!isMounted) return;

        const callsList = [];
        snapshot.forEach(doc => {
          callsList.push({ id: doc.id, ...doc.data() });
        });
        setLiveCalls(callsList);
        setCallsLastRefreshed(new Date().toLocaleTimeString());
        setIsLoadingCalls(false);
      } catch (error) {
        console.error('Error loading Dialpad calls:', error);
        if (!isMounted) return;
        
        // Fallback: if index is missing, query without orderBy
        try {
          const callsQueryFallback = query(
            collection(db, 'dialpad_calls'),
            where('dateStarted', '>=', start),
            where('dateStarted', '<=', end + 'T23:59:59Z'),
            limit(10000)
          );
          
          const fallbackSnapshot = await getDocsFromServer(callsQueryFallback);
          if (!isMounted) return;

          const callsList = [];
          fallbackSnapshot.forEach(doc => {
            callsList.push({ id: doc.id, ...doc.data() });
          });
          // Sort client-side
          callsList.sort((a, b) => b.dateStarted.localeCompare(a.dateStarted));
          setLiveCalls(callsList);
          setCallsLastRefreshed(new Date().toLocaleTimeString());
          setIsLoadingCalls(false);
        } catch (fallbackError) {
          console.error('Fallback calls fetch failed:', fallbackError);
          const isQuota = fallbackError?.code === 'resource-exhausted' || 
            String(fallbackError?.message || '').toLowerCase().includes('quota') || 
            String(fallbackError?.message || '').toLowerCase().includes('resource_exhausted');
          if (isQuota) {
            setIsQuotaExceeded(true);
          }
          if (isMounted) {
            onShowToast?.(isQuota ? 'Database daily quota reached while loading calls' : 'Failed to load call logs', 'error');
            setIsLoadingCalls(false);
          }
        }
      } finally {
        clearTimeout(safetyTimeout);
        if (isMounted) {
          setIsLoadingCalls(false);
        }
      }
    }

    loadCallsData();

    return () => {
      isMounted = false;
    };
  }, [effectiveCallsWindow.start, effectiveCallsWindow.end, selectedStaffId, pollTrigger]);

  // Load Qandle activities when activeSubTab or effectiveQandleWindow changes
  useEffect(() => {
    let isMounted = true;
    
    async function loadQandleData() {
      if (activeSubTab !== 'qandle' && activeSubTab !== 'overview') return;
      const windowChanged = lastQandleWindowRef.current.start !== effectiveQandleWindow.start || lastQandleWindowRef.current.end !== effectiveQandleWindow.end;
      if (qandleDocs.length === 0 || windowChanged) {
        setIsLoadingQandle(true);
        lastQandleWindowRef.current = { start: effectiveQandleWindow.start, end: effectiveQandleWindow.end };
      }

      // 4-second safety timeout
      const safetyTimeout = setTimeout(() => {
        if (isMounted) {
          setIsLoadingQandle(false);
        }
      }, 4000);

      const { start, end } = effectiveQandleWindow;
      
      try {
        console.log(`[Qandle] Querying activities from ${start} to ${end}...`);
        const qandleQuery = query(
          collection(db, 'qandle_activities'),
          where('date', '>=', start),
          where('date', '<=', end),
          orderBy('date', 'desc'),
          limit(1000)
        );

        // Try Cache first (instant response)
        try {
          const cacheSnapshot = await getDocsFromCache(qandleQuery);
          if (cacheSnapshot && !cacheSnapshot.empty) {
            const activitiesList = [];
            cacheSnapshot.forEach(doc => {
              activitiesList.push({ id: doc.id, ...doc.data() });
            });
            if (isMounted) {
              setQandleDocs(activitiesList);
              setIsLoadingQandle(false);
            }
          }
        } catch (cacheErr) {
          // Try fallback cache lookup (no orderBy)
          try {
            const qandleQueryFallback = query(
              collection(db, 'qandle_activities'),
              where('date', '>=', start),
              where('date', '<=', end),
              limit(1000)
            );
            const cacheFallbackSnapshot = await getDocsFromCache(qandleQueryFallback);
            if (cacheFallbackSnapshot && !cacheFallbackSnapshot.empty) {
              const activitiesList = [];
              cacheFallbackSnapshot.forEach(doc => {
                activitiesList.push({ id: doc.id, ...doc.data() });
              });
              activitiesList.sort((a, b) => b.date.localeCompare(a.date));
              if (isMounted) {
                setQandleDocs(activitiesList);
                setIsLoadingQandle(false);
              }
            }
          } catch (e) {}
        }

        // Fetch from Server in background
        const snapshot = await getDocsFromServer(qandleQuery);
        if (!isMounted) return;

        const activitiesList = [];
        snapshot.forEach(doc => {
          activitiesList.push({ id: doc.id, ...doc.data() });
        });
        setQandleDocs(activitiesList);
        setQandleLastRefreshed(new Date().toLocaleTimeString());
        setIsLoadingQandle(false);
      } catch (error) {
        console.error('Error loading Qandle activities:', error);
        if (!isMounted) return;
        
        // Fallback: if index is missing, query without orderBy
        try {
          const qandleQueryFallback = query(
            collection(db, 'qandle_activities'),
            where('date', '>=', start),
            where('date', '<=', end),
            limit(1000)
          );
          
          const fallbackSnapshot = await getDocsFromServer(qandleQueryFallback);
          if (!isMounted) return;

          const activitiesList = [];
          fallbackSnapshot.forEach(doc => {
            activitiesList.push({ id: doc.id, ...doc.data() });
          });
          // Sort client-side
          activitiesList.sort((a, b) => b.date.localeCompare(a.date));
          setQandleDocs(activitiesList);
          setQandleLastRefreshed(new Date().toLocaleTimeString());
          setIsLoadingQandle(false);
        } catch (fallbackError) {
          console.error('Fallback Qandle fetch failed:', fallbackError);
          if (isMounted) {
            onShowToast?.('Failed to load Qandle logs', 'error');
            setIsLoadingQandle(false);
          }
        }
      } finally {
        clearTimeout(safetyTimeout);
        if (isMounted) {
          setIsLoadingQandle(false);
        }
      }
    }
    
    loadQandleData();
    return () => { isMounted = false; };
  }, [activeSubTab, effectiveQandleWindow.start, effectiveQandleWindow.end, qandleRefreshTrigger, pollTrigger]);

  // Load CRM activities when activeSubTab or effectiveCrmWindow changes
  useEffect(() => {
    let isMounted = true;
    
    async function loadCrmData() {
      if (activeSubTab !== 'crm_activities') return;
      const windowChanged = lastCrmWindowRef.current.start !== effectiveCrmWindow.start || lastCrmWindowRef.current.end !== effectiveCrmWindow.end;
      if (crmDocs.length === 0 || windowChanged) {
        setIsLoadingCrm(true);
        lastCrmWindowRef.current = { start: effectiveCrmWindow.start, end: effectiveCrmWindow.end };
      }

      // 4-second safety timeout
      const safetyTimeout = setTimeout(() => {
        if (isMounted) {
          setIsLoadingCrm(false);
        }
      }, 4000);

      const { start, end } = effectiveCrmWindow;
      
      try {
        console.log(`[CRM] Querying activities from ${start} to ${end}...`);
        const crmQuery = query(
          collection(db, 'crm_activities'),
          where('dateKey', '>=', start),
          where('dateKey', '<=', end),
          orderBy('dateKey', 'desc'),
          limit(1000)
        );

        // Try Cache first (instant response)
        try {
          const cacheSnapshot = await getDocsFromCache(crmQuery);
          if (cacheSnapshot && !cacheSnapshot.empty) {
            const activitiesList = [];
            cacheSnapshot.forEach(doc => {
              activitiesList.push({ id: doc.id, ...doc.data() });
            });
            if (isMounted) {
              setCrmDocs(activitiesList);
              setIsLoadingCrm(false);
            }
          }
        } catch (cacheErr) {
          // Try fallback cache lookup (no orderBy)
          try {
            const crmQueryFallback = query(
              collection(db, 'crm_activities'),
              where('dateKey', '>=', start),
              where('dateKey', '<=', end),
              limit(1000)
            );
            const cacheFallbackSnapshot = await getDocsFromCache(crmQueryFallback);
            if (cacheFallbackSnapshot && !cacheFallbackSnapshot.empty) {
              const activitiesList = [];
              cacheFallbackSnapshot.forEach(doc => {
                activitiesList.push({ id: doc.id, ...doc.data() });
              });
              activitiesList.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
              if (isMounted) {
                setCrmDocs(activitiesList);
                setIsLoadingCrm(false);
              }
            }
          } catch (e) {}
        }

        // Fetch from Server in background
        const snapshot = await getDocsFromServer(crmQuery);
        if (!isMounted) return;

        const activitiesList = [];
        snapshot.forEach(doc => {
          activitiesList.push({ id: doc.id, ...doc.data() });
        });
        setCrmDocs(activitiesList);
        setCrmLastRefreshed(new Date().toLocaleTimeString());
        setIsLoadingCrm(false);
      } catch (error) {
        console.error('Error loading CRM activities:', error);
        if (!isMounted) return;
        
        // Fallback: if index is missing, query without orderBy
        try {
          const crmQueryFallback = query(
            collection(db, 'crm_activities'),
            where('dateKey', '>=', start),
            where('dateKey', '<=', end),
            limit(1000)
          );
          
          const fallbackSnapshot = await getDocsFromServer(crmQueryFallback);
          if (!isMounted) return;

          const activitiesList = [];
          fallbackSnapshot.forEach(doc => {
            activitiesList.push({ id: doc.id, ...doc.data() });
          });
          // Sort client-side
          activitiesList.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
          setCrmDocs(activitiesList);
          setCrmLastRefreshed(new Date().toLocaleTimeString());
          setIsLoadingCrm(false);
        } catch (fallbackError) {
          console.error('Fallback CRM fetch failed:', fallbackError);
          if (isMounted) {
            onShowToast?.('Failed to load CRM activities', 'error');
            setIsLoadingCrm(false);
          }
        }
      } finally {
        clearTimeout(safetyTimeout);
        if (isMounted) {
          setIsLoadingCrm(false);
        }
      }
    }

    loadCrmData();

    return () => {
      isMounted = false;
    };
  }, [activeSubTab, effectiveCrmWindow.start, effectiveCrmWindow.end, pollTrigger]);

  // Generate Call logs detail rows based on real kpiDocs logs
  const mockCallsList = useMemo(() => {
    const list = [];
    const companiesList = ['Microsoft', 'Google', 'Recruitly', 'BP Energy', 'HSBC Bank', 'Deloitte', 'Dialpad Corp', 'Vodafone', 'Shell', 'Strata Civils'];
    const candidatesList = ['Emile Brand', 'Alex Herzenberg', 'Gabriella Maartens', 'Wendy Campbell', 'Matthew Sparks', 'Toni Tree', 'Ryan Mc Dougall', 'Sean Owen'];

    const { start, end } = effectiveCallsWindow;

    kpiDocs.forEach(doc => {
      if (doc.date >= start && doc.date <= end) {
        const staffMember = staff.find(s => s.id === doc.staffId);
        if (!staffMember) return;

        // Apply filters
        if (selectedStaffId !== 'all' && doc.staffId !== selectedStaffId) return;
        if (!isAllDepts && (!staffMember.department || !selectedDepts.includes(staffMember.department))) return;
        if (!isAllCompanies && (!staffMember.companyId || !selectedCompanyIds.includes(staffMember.companyId))) return;

        const countOver5 = doc.callsOver5Min || 0;
        const totalCalls = doc.callsTotal || 0;

        const limit = Math.min(6, totalCalls);
        for (let i = 0; i < limit; i++) {
          const isOver5 = i < countOver5;
          const duration = isOver5 
            ? (300 + (i * 45) + (doc.totalTalkTimeSeconds % 180))
            : (30 + (i * 25) + (doc.totalTalkTimeSeconds % 60));
          
          const direction = i % 2 === 0 ? 'Outbound' : 'Inbound';
          const isClient = i % 2 === 0;
          const targetName = isClient 
            ? companiesList[(i + doc.staffId.charCodeAt(2)) % companiesList.length]
            : candidatesList[(i + doc.staffId.charCodeAt(3)) % candidatesList.length];

          list.push({
            id: `call-${doc.staffId}-${doc.date}-${i}`,
            staffId: doc.staffId,
            staffName: staffMember.fullName,
            department: staffMember.department,
            direction,
            date: doc.date,
            time: `${10 + (i % 6)}:${String((i * 12) % 60).padStart(2, '0')}:00`,
            targetName,
            targetType: isClient ? 'Client' : 'Candidate',
            duration,
            hasRecording: duration > 180,
            disposition: i % 3 === 0 ? 'Connected' : i % 3 === 1 ? 'Left Message' : 'Connected',
            transcript: `
              [00:03] ${staffMember.fullName}: Hello, this is ${staffMember.fullName} from Humres Technical. Hope you are well!
              [00:10] ${targetName}: Hi ${staffMember.fullName}, yes, doing good. Thanks for calling.
              [00:18] ${staffMember.fullName}: I wanted to follow up regarding the ${isClient ? 'ongoing placement requirements' : 'CV application details'} we discussed. 
              [00:32] ${targetName}: Yes, I read through the specification. We are looking for someone with strong structural design experience and AutoCAD expertise.
              [00:45] ${staffMember.fullName}: Perfect, the candidate I sent over has 5 years of structural engineering design experience specifically in concrete structures and is highly proficient in AutoCAD.
              [01:05] ${targetName}: That sounds very relevant. Let's schedule an interview. I am free this Thursday afternoon.
              [01:15] ${staffMember.fullName}: Excellent, I will arrange it and send the invite. Thanks again!
            `
          });
        }
      }
    });

    return list.sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time));
  }, [kpiDocs, effectiveCallsWindow, staff, selectedStaffId, selectedDepts, isAllDepts, selectedCompanyIds, isAllCompanies]);

  // Format the raw live calls from the webhook database
  const formattedLiveCalls = useMemo(() => {
    const { start, end } = effectiveCallsWindow;
    const staffMap = new Map(staff.map(s => [s.id, s]));

    return liveCalls
      .map(call => {
        let dateVal = '';
        let timeVal = '';
        if (call.dateStarted) {
          let dateObj = null;
          if (typeof call.dateStarted === 'string') {
            dateObj = new Date(call.dateStarted);
          } else if (typeof call.dateStarted === 'number') {
            const ms = call.dateStarted < 9999999999 ? call.dateStarted * 1000 : call.dateStarted;
            dateObj = new Date(ms);
          } else if (call.dateStarted.seconds) {
            dateObj = new Date(call.dateStarted.seconds * 1000);
          } else if (call.dateStarted instanceof Date) {
            dateObj = call.dateStarted;
          }

          if (dateObj && !isNaN(dateObj.getTime())) {
            try {
              // Format to Europe/London timezone for consistent UK local business hours
              dateVal = CA_FORMATTER.format(dateObj);
              timeVal = GB_FORMATTER.format(dateObj);
            } catch (errFormat) {
              const year = dateObj.getFullYear();
              const month = String(dateObj.getMonth() + 1).padStart(2, '0');
              const day = String(dateObj.getDate()).padStart(2, '0');
              dateVal = `${year}-${month}-${day}`;
              
              const hours = String(dateObj.getHours()).padStart(2, '0');
              const minutes = String(dateObj.getMinutes()).padStart(2, '0');
              const seconds = String(dateObj.getSeconds()).padStart(2, '0');
              timeVal = `${hours}:${minutes}:${seconds}`;
            }
          }
        }

        const targetTypeVal = call.targetType 
          ? (call.targetType.toLowerCase().includes('cand') ? 'Candidate' : 'Client')
          : '';

        return {
          id: call.id || call.conversationId,
          staffId: call.handlerId,
          staffName: call.handlerName,
          department: call.department || '',
          direction: call.direction === 'inbound' ? 'Inbound' : 'Outbound',
          date: dateVal,
          time: timeVal,
          targetName: call.crmName || call.externalName || call.externalNumber || 'Unknown',
          targetType: targetTypeVal,
          classificationSource: call.classificationSource || '',
          crmId: call.crmId || '',
          crmRef: call.crmRef || '',
          crmName: call.crmName || '',
          crmType: call.crmType || '',
          crmCompany: call.crmCompany || '',
          aiReason: call.aiClassificationReason || '',
          duration: call.durationSeconds || 0,
          connected: call.connected !== false,
          hasRecording: call.wasRecorded,
          recordingUrl: call.recordingUrl,
          transcript: call.transcript || 'No transcript generated yet.',
          disposition: call.disposition || '',
          recapSummary: call.recapSummary || '',
          recapOutcome: call.recapOutcome || '',
          externalNumber: call.externalNumber || '',
          masterCallId: call.masterCallId || '',
          entryPointCallId: call.entryPointCallId || '',
          conversationId: call.conversationId || '',
          dateStarted: call.dateStarted || '',
          timestamp: call.dateStarted ? new Date(call.dateStarted).getTime() : 0,
          isAlpha: Boolean(call.isAlpha),
          alphaType: call.alphaType || '',
          alphaDetails: call.alphaDetails || '',
          isCallback: Boolean(call.isCallback),
          callbackTimeframe: call.callbackTimeframe || '',
          callbackDetails: call.callbackDetails || ''
        };
      })
      .filter(call => {
        if (!call.staffId) return false; // Filter out system/routing/unmapped call legs
        if (call.date && (call.date < start || call.date > end)) return false;
        if (selectedStaffId !== 'all' && call.staffId !== selectedStaffId) return false;
        if (!isAllDepts && (!call.department || !selectedDepts.includes(call.department))) return false;
        if (!isAllCompanies) {
          const staffMember = staffMap.get(call.staffId);
          if (!staffMember || !staffMember.companyId || !selectedCompanyIds.includes(staffMember.companyId)) return false;
        }
        return true;
      });
  }, [liveCalls, effectiveCallsWindow, selectedStaffId, selectedDepts, isAllDepts, selectedCompanyIds, isAllCompanies, staff]);

  const displayCallsList = useMemo(() => {
    const rawList = hasRealCalls ? formattedLiveCalls : mockCallsList;
    if (!rawList || rawList.length === 0) return [];
    
    // Consolidate duplicate call legs
    const groups = [];
    const idToGroupMap = new Map();

    for (const call of rawList) {
      let matchedGroup = null;
      const callTime = call.timestamp || (call.dateStarted ? new Date(call.dateStarted).getTime() : 0);
      
      if (call.masterCallId && idToGroupMap.has(call.masterCallId)) {
        matchedGroup = idToGroupMap.get(call.masterCallId);
      } else if (call.entryPointCallId && idToGroupMap.has(call.entryPointCallId)) {
        matchedGroup = idToGroupMap.get(call.entryPointCallId);
      } else {
        const cid = call.conversationId || call.primaryCallId || call.id;
        if (cid && idToGroupMap.has(cid)) {
          matchedGroup = idToGroupMap.get(cid);
        }
      }
      
      if (matchedGroup) {
        const cid = call.conversationId || call.primaryCallId || call.id;
        if (cid) {
          matchedGroup.callIds.add(cid);
          idToGroupMap.set(cid, matchedGroup);
        }
        if (call.masterCallId) {
          matchedGroup.masterCallIds.add(call.masterCallId);
          idToGroupMap.set(call.masterCallId, matchedGroup);
        }
        if (call.entryPointCallId) {
          matchedGroup.entryPointCallIds.add(call.entryPointCallId);
          idToGroupMap.set(call.entryPointCallId, matchedGroup);
        }
        if (call.externalNumber) matchedGroup.externalNumbers.add(call.externalNumber);
        matchedGroup.legs.push(call);
      } else {
        const cid = call.conversationId || call.primaryCallId || call.id;
        const newGroup = {
          baseTime: callTime,
          callIds: new Set([cid].filter(Boolean)),
          masterCallIds: new Set(call.masterCallId ? [call.masterCallId] : []),
          entryPointCallIds: new Set(call.entryPointCallId ? [call.entryPointCallId] : []),
          externalNumbers: new Set(call.externalNumber ? [call.externalNumber] : []),
          legs: [call]
        };
        
        if (cid) idToGroupMap.set(cid, newGroup);
        if (call.masterCallId) idToGroupMap.set(call.masterCallId, newGroup);
        if (call.entryPointCallId) idToGroupMap.set(call.entryPointCallId, newGroup);
        
        groups.push(newGroup);
      }
    }

    return groups.map(group => {
      // Prefer legs that have an external phone number (for CRM matching) and longer talk time
      group.legs.sort((a, b) => {
        const hasPhoneA = !!a.externalNumber;
        const hasPhoneB = !!b.externalNumber;
        if (hasPhoneA !== hasPhoneB) return hasPhoneA ? -1 : 1; // Prioritize hasPhone === true
        
        const talkA = Number(a.duration || 0);
        const talkB = Number(b.duration || 0);
        return talkB - talkA;
      });
      
      const primary = group.legs[0];
      const duration = Math.max(...group.legs.map(l => Number(l.duration || 0)));
      const connected = group.legs.some(l => l.connected === true);
      const isAlpha = group.legs.some(l => l.isAlpha);
      const alphaLeg = group.legs.find(l => l.isAlpha);
      const isCallback = group.legs.some(l => l.isCallback);
      const cbLeg = group.legs.find(l => l.isCallback);

      return {
        ...primary,
        duration,
        connected,
        isAlpha,
        alphaType: alphaLeg ? alphaLeg.alphaType : primary.alphaType,
        alphaDetails: alphaLeg ? alphaLeg.alphaDetails : primary.alphaDetails,
        isCallback,
        callbackTimeframe: cbLeg ? cbLeg.callbackTimeframe : primary.callbackTimeframe,
        callbackDetails: cbLeg ? cbLeg.callbackDetails : primary.callbackDetails
      };
    });
  }, [hasRealCalls, formattedLiveCalls, mockCallsList]);

  // Aggregator for the KPI Overview Dashboard and Activity Heatmap
  const overviewStats = useMemo(() => {
    const recruiterStats = {};
    
    // Initialize stats for each staff in filteredStaffList
    filteredStaffList.forEach(s => {
      recruiterStats[s.id] = {
        staff: s,
        calls: 0,
        connected: 0,
        clientCalls: 0,
        candidateCalls: 0,
        talkTimeSeconds: 0,
        qandleProductiveSeconds: 0,
        qandleArrival: '-',
        qandleLeft: '-',
        lastCallTime: '-',
        over5m: 0,
        over10m: 0,
        callbacks: 0,
        alpha: 0,
        hourlyCalls: Array(24).fill(0),
        cvsSent: 0,
        speculativeCvs: 0,
        interviews: 0,
        opportunities: 0,
        jobsTaken: 0,
        placementsCount: 0
      };
    });
    
    // Pre-compute maps for O(1) lookups
    const emailToStaffIdMap = new Map();
    const qandleEmailToStaffIdMap = new Map();
    const codeToStaffIdMap = new Map();
    const nameToStaffIdMap = new Map();

    filteredStaffList.forEach(s => {
      // 1. Dialpad call email lookup map
      const dialpadEmail = (s.dialpadEmail || '').toLowerCase().trim();
      if (dialpadEmail) emailToStaffIdMap.set(dialpadEmail, s.id);
      
      const busEmail = (s.businessEmail || '').toLowerCase().trim();
      if (busEmail) emailToStaffIdMap.set(busEmail, s.id);

      const persEmail = (s.personalEmail || '').toLowerCase().trim();
      if (persEmail) emailToStaffIdMap.set(persEmail, s.id);

      const aliases = Array.isArray(s.additionalEmails) ? s.additionalEmails : [];
      aliases.forEach(alias => {
        const cleanAlias = (alias || '').toLowerCase().trim();
        if (cleanAlias) emailToStaffIdMap.set(cleanAlias, s.id);
      });

      // 2. Qandle email lookup map
      const qandleEmail = (s.qandleEmail || '').toLowerCase().trim();
      if (qandleEmail) qandleEmailToStaffIdMap.set(qandleEmail, s.id);

      // 3. Employee code lookup map
      const empCode = (s.employeeCode || '').trim().toUpperCase();
      if (empCode) codeToStaffIdMap.set(empCode, s.id);

      // 4. Staff name lookup map
      const fullName = (s.fullName || '').toLowerCase().trim();
      if (fullName) nameToStaffIdMap.set(fullName, s.id);
    });

    const findStaffIdForCall = (call) => {
      if (call.staffId && recruiterStats[call.staffId]) {
        return call.staffId;
      }
      const handlerEmail = (call.handlerEmail || '').toLowerCase().trim();
      if (handlerEmail && emailToStaffIdMap.has(handlerEmail)) {
        return emailToStaffIdMap.get(handlerEmail);
      }
      return null;
    };

    const findStaffIdForQandle = (qDoc) => {
      if (qDoc.staffId && recruiterStats[qDoc.staffId]) {
        return qDoc.staffId;
      }
      const docEmail = (qDoc.qandleEmail || '').toLowerCase().trim();
      if (docEmail && qandleEmailToStaffIdMap.has(docEmail)) {
        return qandleEmailToStaffIdMap.get(docEmail);
      }
      const docCode = (qDoc.employeeCode || '').trim().toUpperCase();
      if (docCode && codeToStaffIdMap.has(docCode)) {
        return codeToStaffIdMap.get(docCode);
      }
      const qName = (qDoc.staffName || '').toLowerCase().trim();
      if (qName && nameToStaffIdMap.has(qName)) {
        return nameToStaffIdMap.get(qName);
      }
      return null;
    };

    let totalCalls = 0;
    let totalConnected = 0;
    let totalTalkTimeSeconds = 0;
    let totalCallbacks = 0;
    let totalAlpha = 0;
    let totalOver5m = 0;
    let totalOver10m = 0;
    const globalHourlyCalls = Array(24).fill(0);
    const callStatusCounts = {};
    let outboundCount = 0;
    let inboundCount = 0;

    displayCallsList.forEach(call => {
      const staffId = call.staffId;
      if (!staffId) return;
      
      const stats = recruiterStats[staffId];
      if (!stats) return;
      stats.calls++;
      totalCalls++;

      if (call.direction === 'Outbound') {
        outboundCount++;
      } else {
        inboundCount++;
      }

      const status = call.disposition || 'Unknown';
      callStatusCounts[status] = (callStatusCounts[status] || 0) + 1;

      const isConnected = call.duration > 0 || call.connected === true;
      if (isConnected) {
        stats.connected++;
        totalConnected++;
        stats.talkTimeSeconds += call.duration;
        totalTalkTimeSeconds += call.duration;

        let target = call.targetType;
        if (!target) {
          if (call.crmType === 'CANDIDATE') {
            target = 'Candidate';
          } else if (call.crmType === 'CONTACT' || call.crmType === 'COMPANY') {
            target = 'Client';
          } else {
            const cleanPhone = (call.externalNumber || '').replace(/[^0-9+]/g, '').trim();
            const cached = cleanPhone && window._crmCache && window._crmCache[`${cleanPhone}_`];
            if (cached && cached.matched) {
              target = cached.type === 'CANDIDATE' ? 'Candidate' : 'Client';
            } else {
              target = (call.direction === 'Inbound') ? 'Client' : 'Candidate';
            }
          }
        }

        if (target === 'Client') {
          stats.clientCalls++;
        } else {
          stats.candidateCalls++;
        }
      }

      if (call.duration >= 300) {
        stats.over5m++;
        totalOver5m++;
      }
      if (call.duration >= 600) {
        stats.over10m++;
        totalOver10m++;
      }

      const isCB = call.isCallback || 
                   (call.disposition || '').toLowerCase().includes('callback') || 
                   (call.disposition || '').toLowerCase().includes('cb');
      if (isCB) {
        stats.callbacks++;
        totalCallbacks++;
      }

      const isAlpha = call.isAlpha || 
                      (call.disposition || '').toLowerCase().includes('alpha') || 
                      (call.recapSummary || '').toLowerCase().includes('opportunity') || 
                      (call.recapSummary || '').toLowerCase().includes('alpha');
      if (isAlpha) {
        stats.alpha++;
        totalAlpha++;
      }

      if (call.time) {
        const hr = parseInt(call.time.split(':')[0], 10);
        if (!isNaN(hr) && hr >= 0 && hr < 24) {
          stats.hourlyCalls[hr]++;
          globalHourlyCalls[hr]++;
        }
      }

      if (call.time) {
        if (stats.lastCallTime === '-' || call.time.localeCompare(stats.lastCallTime) > 0) {
          stats.lastCallTime = call.time.substring(0, 5);
        }
      }
    });

    qandleDocs.forEach(qDoc => {
      const staffId = findStaffIdForQandle(qDoc);
      if (!staffId) return;

      const stats = recruiterStats[staffId];
      if (!stats) return;
      if (qDoc.productiveTimeSeconds) {
        stats.qandleProductiveSeconds += qDoc.productiveTimeSeconds;
      }
      
      if (qDoc.arrivalTime && qDoc.arrivalTime !== '-') {
        if (stats.qandleArrival === '-' || qDoc.arrivalTime < stats.qandleArrival) {
          stats.qandleArrival = qDoc.arrivalTime;
        }
      }
      if (qDoc.leftTime && qDoc.leftTime !== '-') {
        if (stats.qandleLeft === '-' || qDoc.leftTime > stats.qandleLeft) {
          stats.qandleLeft = qDoc.leftTime;
        }
      }
    });

    // Aggregate daily KPI scorecards (cvsSent, speculativeCvs, interviews, jobsTaken)
    const { start: oStart, end: oEnd } = overviewDateRangeWindow;
    kpiDocs.forEach(doc => {
      if (!doc.date || doc.date < oStart || doc.date > oEnd) return;
      const stats = recruiterStats[doc.staffId];
      if (stats) {
        if (doc.cvsSent) stats.cvsSent += doc.cvsSent;
        if (doc.speculativeCvs) stats.speculativeCvs += doc.speculativeCvs;
        if (doc.interviews) stats.interviews += doc.interviews;
        if (doc.opportunities) stats.opportunities += doc.opportunities;
        if (doc.jobsTaken) stats.jobsTaken += doc.jobsTaken;
      }
    });

    // Aggregate placements (with splits)
    if (Array.isArray(placements)) {
      placements.forEach(p => {
        if (!p.splits) return;
        const pDate = p.date || (p.createdAt ? p.createdAt.substring(0, 10) : '');
        if (!pDate || pDate < oStart || pDate > oEnd) return;
        
        p.splits.forEach(sp => {
          const stats = recruiterStats[sp.staffId];
          if (stats) {
            stats.placementsCount += 1;
          }
        });
      });
    }

    // Calculate global sums for CRM activities
    let totalCvsSent = 0;
    let totalSpeculativeCvs = 0;
    let totalInterviews = 0;
    let totalJobsTaken = 0;
    let totalOpportunities = 0;
    let totalPlacements = 0;

    Object.values(recruiterStats).forEach(r => {
      totalCvsSent += r.cvsSent;
      totalSpeculativeCvs += r.speculativeCvs;
      totalInterviews += r.interviews;
      totalJobsTaken += r.jobsTaken;
      totalOpportunities += r.opportunities;
      totalPlacements += r.placementsCount;
    });

    const recruiterRows = Object.values(recruiterStats);

    // Calculate earliest and latest call hours dynamically to prevent cutting off early/late calls (like 4AM or 8PM)
    let earliestHour = 8;
    let latestHour = 18;
    displayCallsList.forEach(call => {
      if (call.time) {
        const hr = parseInt(call.time.split(':')[0], 10);
        if (!isNaN(hr) && hr >= 0 && hr < 24) {
          if (hr < earliestHour) earliestHour = hr;
          if (hr > latestHour) latestHour = hr;
        }
      }
    });

    let peakHour = '-';
    let peakCalls = 0;
    for (let hr = earliestHour; hr <= latestHour; hr++) {
      if (globalHourlyCalls[hr] > peakCalls) {
        peakCalls = globalHourlyCalls[hr];
        peakHour = `${String(hr).padStart(2, '0')}:00`;
      }
    }

    return {
      recruiterRows,
      totalCalls,
      totalConnected,
      connectRate: totalCalls ? Math.round((totalConnected / totalCalls) * 100) : 0,
      avgTalkTime: totalConnected ? Math.round(totalTalkTimeSeconds / totalConnected) : 0,
      totalCallbacks,
      totalAlpha,
      totalOver5m,
      totalOver10m,
      globalHourlyCalls,
      callStatusCounts,
      outboundCount,
      inboundCount,
      peakHour,
      peakCalls,
      earliestHour,
      latestHour,
      totalCvsSent,
      totalSpeculativeCvs,
      totalInterviews,
      totalJobsTaken,
      totalOpportunities,
      totalPlacements
    };
  }, [filteredStaffList, displayCallsList, qandleDocs, kpiDocs, placements, overviewDateRangeWindow]);

  // Sort recruiter rows for the Overview and Heatmap grids
  const sortedRecruiterRows = useMemo(() => {
    let rows = [...(overviewStats.recruiterRows || [])];
    if (selectedStaffId !== 'all') {
      rows = rows.filter(r => r.staff.id === selectedStaffId);
    }
    rows.sort((a, b) => {
      let valA, valB;
      if (overviewSortField === 'recruiter') {
        valA = (a.staff.fullName || a.staff.full_name || '').toLowerCase().trim();
        valB = (b.staff.fullName || b.staff.full_name || '').toLowerCase().trim();
      } else if (overviewSortField === 'calls') {
        valA = a.calls;
        valB = b.calls;
      } else if (overviewSortField === 'connected') {
        valA = a.connected;
        valB = b.connected;
      } else if (overviewSortField === 'client') {
        valA = a.clientCalls;
        valB = b.clientCalls;
      } else if (overviewSortField === 'candidate') {
        valA = a.candidateCalls;
        valB = b.candidateCalls;
      } else if (overviewSortField === 'talk') {
        valA = a.talkTimeSeconds;
        valB = b.talkTimeSeconds;
      } else if (overviewSortField === 'prd') {
        valA = a.qandleProductiveSeconds;
        valB = b.qandleProductiveSeconds;
      } else if (overviewSortField === 'in') {
        valA = a.qandleArrival;
        valB = b.qandleArrival;
      } else if (overviewSortField === 'out') {
        valA = a.qandleLeft;
        valB = b.qandleLeft;
      } else if (overviewSortField === 'lastCall') {
        valA = a.lastCallTime;
        valB = b.lastCallTime;
      } else if (overviewSortField === 'over5m') {
        valA = a.over5m;
        valB = b.over5m;
      } else if (overviewSortField === 'over10m') {
        valA = a.over10m;
        valB = b.over10m;
      } else if (overviewSortField === 'cvsSent') {
        valA = a.cvsSent;
        valB = b.cvsSent;
      } else if (overviewSortField === 'speculativeCvs') {
        valA = a.speculativeCvs;
        valB = b.speculativeCvs;
      } else if (overviewSortField === 'interviews') {
        valA = a.interviews;
        valB = b.interviews;
      } else if (overviewSortField === 'opportunities') {
        valA = a.opportunities;
        valB = b.opportunities;
      } else if (overviewSortField === 'jobsTaken') {
        valA = a.jobsTaken;
        valB = b.jobsTaken;
      } else if (overviewSortField === 'placementsCount') {
        valA = a.placementsCount;
        valB = b.placementsCount;
      } else {
        return 0;
      }
      
      if (valA === '-' || valA === '') valA = overviewSortAsc ? 'zzzzzz' : -999999;
      if (valB === '-' || valB === '') valB = overviewSortAsc ? 'zzzzzz' : -999999;

      if (valA < valB) return overviewSortAsc ? -1 : 1;
      if (valA > valB) return overviewSortAsc ? 1 : -1;
      return 0;
    });
    return rows;
  }, [overviewStats.recruiterRows, overviewSortField, overviewSortAsc, selectedStaffId]);

  // Aggregate KPI Data from real Firestore kpiDaily collection
  const mockKpiData = useMemo(() => {
    const map = {};
    
    // Initialize map for all staff in staff list
    staff.forEach(s => {
      map[s.id] = {
        inbound: 0,
        outbound: 0,
        totalCalls: 0,
        totalTalkTime: 0,
        callsOver5Min: 0,
        callsOver10Min: 0,
        cvsSent: 0,
        interviews: 0,
        jobsTaken: 0
      };
    });

    const { start, end } = dateRangeWindow;

    kpiDocs.forEach(doc => {
      if (doc.date >= start && doc.date <= end && map[doc.staffId]) {
        const entry = map[doc.staffId];
        entry.inbound += (doc.callsInbound || 0);
        entry.outbound += (doc.callsOutbound || 0);
        entry.totalCalls += (doc.callsTotal || 0);
        entry.totalTalkTime += (doc.totalTalkTimeSeconds || 0);
        entry.callsOver5Min += (doc.callsOver5Min || 0);
        entry.callsOver10Min += (doc.callsOver10Min || 0);
        entry.cvsSent += (doc.cvsSent || 0);
        entry.interviews += (doc.interviews || 0);
        entry.jobsTaken += (doc.jobsTaken || 0);
      }
    });

    return map;
  }, [kpiDocs, dateRangeWindow, staff]);



  // Filter and search call logs list based on user search and direction controls
  // Filter, search and sort call logs list based on user controls and sorting states
  const filteredAndSearchedCalls = useMemo(() => {
    const list = displayCallsList;
    const query = debouncedCallLogsSearch.toLowerCase().trim();

    const filtered = list.filter(call => {
      // 1. Direction Filter
      if (callLogsDirection !== 'all' && call.direction.toLowerCase() !== callLogsDirection) return false;

      // 2. Text Search Query Filter
      if (query) {
        const callerMatch = (call.staffName || '').toLowerCase().includes(query);
        const recipientMatch = (call.targetName || '').toLowerCase().includes(query);
        const numberMatch = (call.externalNumber || '').toLowerCase().includes(query);
        if (!callerMatch && !recipientMatch && !numberMatch) return false;
      }

      // 3. Drill-down cell click category filter
      if (callLogsSubFilter === 'connected') {
        if (call.duration <= 0) return false;
      } else if (callLogsSubFilter === 'client') {
        if (call.targetType !== 'Client') return false;
      } else if (callLogsSubFilter === 'candidate') {
        if (call.targetType !== 'Candidate') return false;
      } else if (callLogsSubFilter === 'over5m') {
        if (call.duration < 300) return false;
      } else if (callLogsSubFilter === 'over10m') {
        if (call.duration < 600) return false;
      } else if (callLogsSubFilter === 'callback') {
        const isCB = call.isCallback || 
                     (call.disposition || '').toLowerCase().includes('callback') || 
                     (call.disposition || '').toLowerCase().includes('cb');
        if (!isCB) return false;
      } else if (callLogsSubFilter === 'alpha') {
        const isAlpha = call.isAlpha || 
                        (call.disposition || '').toLowerCase().includes('alpha') || 
                        (call.recapSummary || '').toLowerCase().includes('opportunity') || 
                        (call.recapSummary || '').toLowerCase().includes('alpha');
        if (!isAlpha) return false;
      }

      return true;
    });

    // Sort calls client-side
    return filtered.sort((a, b) => {
      let valA = a[callLogsSortField];
      let valB = b[callLogsSortField];

      if (callLogsSortField === 'date') {
        // Sort chronologically using date + time strings combined
        valA = `${a.date}T${a.time}`;
        valB = `${b.date}T${b.time}`;
      }

      // Check if they are numbers (or numeric strings)
      const isNumA = typeof valA === 'number' || (valA && !isNaN(valA) && !isNaN(parseFloat(valA)));
      const isNumB = typeof valB === 'number' || (valB && !isNaN(valB) && !isNaN(parseFloat(valB)));

      if (isNumA && isNumB) {
        const numA = Number(valA || 0);
        const numB = Number(valB || 0);
        return callLogsSortDirection === 'asc' ? numA - numB : numB - numA;
      }

      // Default case: Compare as case-insensitive strings
      const strA = String(valA || '').toLowerCase();
      const strB = String(valB || '').toLowerCase();
      const cmp = strA.localeCompare(strB);
      return callLogsSortDirection === 'asc' ? cmp : -cmp;
    });
  }, [displayCallsList, debouncedCallLogsSearch, callLogsDirection, callLogsSortField, callLogsSortDirection, callLogsSubFilter]);

  // Paginated chunk to display
  const displayCallsChunk = useMemo(() => {
    const startIdx = (callLogsPage - 1) * callLogsPageSize;
    return filteredAndSearchedCalls.slice(startIdx, startIdx + callLogsPageSize);
  }, [filteredAndSearchedCalls, callLogsPage]);

  const totalCallLogsPages = useMemo(() => {
    return Math.max(1, Math.ceil(filteredAndSearchedCalls.length / callLogsPageSize));
  }, [filteredAndSearchedCalls]);

  // Reset page when search filters change
  useEffect(() => {
    setCallLogsPage(1);
  }, [callLogsSearch, callLogsDirection]);

  // Format and filter Qandle activities based on global division and recruiter filters
  const displayQandleList = useMemo(() => {
    return qandleDocs
      .map(doc => {
        const matchedStaff = staff.find(s => s.id === doc.staffId) || {};
        return {
          ...doc,
          department: matchedStaff.department || 'General',
          staffStatus: matchedStaff.status || 'active',
        };
      })
      .filter(doc => {
        if (!doc.staffId) return false;
        if (selectedStaffId !== 'all' && doc.staffId !== selectedStaffId) return false;
        if (!isAllDepts && (!doc.department || !selectedDepts.includes(doc.department))) return false;
        if (!isAllCompanies) {
          const matchedStaff = staff.find(s => s.id === doc.staffId);
          if (!matchedStaff || !matchedStaff.companyId || !selectedCompanyIds.includes(matchedStaff.companyId)) return false;
        }
        return true;
      });
  }, [qandleDocs, staff, selectedStaffId, selectedDepts, isAllDepts, selectedCompanyIds, isAllCompanies]);

  // Filter, search, and sort Qandle activities
  const filteredAndSearchedQandle = useMemo(() => {
    const list = displayQandleList;
    const query = debouncedQandleSearch.toLowerCase().trim();

    const filtered = list.filter(doc => {
      if (query) {
        const nameMatch = (doc.staffName || '').toLowerCase().includes(query);
        const codeMatch = (doc.employeeCode || '').toLowerCase().includes(query);
        if (!nameMatch && !codeMatch) return false;
      }
      return true;
    });

    // Sort client-side
    return filtered.sort((a, b) => {
      let valA = a[qandleSortField];
      let valB = b[qandleSortField];

      if (qandleSortField === 'date') {
        valA = a.date || '';
        valB = b.date || '';
      }

      // Check if they are numbers (or numeric strings)
      const isNumA = typeof valA === 'number' || (valA && !isNaN(valA) && !isNaN(parseFloat(valA)));
      const isNumB = typeof valB === 'number' || (valB && !isNaN(valB) && !isNaN(parseFloat(valB)));

      if (isNumA && isNumB) {
        const numA = Number(valA || 0);
        const numB = Number(valB || 0);
        return qandleSortDirection === 'asc' ? numA - numB : numB - numA;
      }

      // Default case: Compare as case-insensitive strings
      const strA = String(valA || '').toLowerCase();
      const strB = String(valB || '').toLowerCase();
      const cmp = strA.localeCompare(strB);
      return qandleSortDirection === 'asc' ? cmp : -cmp;
    });
  }, [displayQandleList, debouncedQandleSearch, qandleSortField, qandleSortDirection]);

  // Paginated Qandle list
  const qandlePageSize = 10;
  const displayQandleChunk = useMemo(() => {
    const startIdx = (qandlePage - 1) * qandlePageSize;
    return filteredAndSearchedQandle.slice(startIdx, startIdx + qandlePageSize);
  }, [filteredAndSearchedQandle, qandlePage]);

  const totalQandlePages = useMemo(() => {
    return Math.max(1, Math.ceil(filteredAndSearchedQandle.length / qandlePageSize));
  }, [filteredAndSearchedQandle]);

  // Reset Qandle page on search/filter change
  useEffect(() => {
    setQandlePage(1);
  }, [qandleSearch, selectedDepts, selectedStaffId, qandleTimeRange]);

  // Format and filter CRM activities
  const displayCrmList = useMemo(() => {
    const staffMap = new Map(staff.map(s => [s.id, s]));
    return crmDocs
      .map(doc => {
        const matchedStaff = staffMap.get(doc.recruiterId) || {};
        return {
          ...doc,
          department: matchedStaff.department || 'General',
          staffStatus: matchedStaff.status || 'active',
        };
      })
      .filter(doc => {
        if (crmActivityFilter !== 'all' && doc.activityType !== crmActivityFilter) return false;
        if (selectedStaffId !== 'all' && doc.recruiterId !== selectedStaffId) return false;
        if (!isAllDepts && (!doc.department || !selectedDepts.includes(doc.department))) return false;
        if (!isAllCompanies) {
          const matchedRecruiter = staffMap.get(doc.recruiterId);
          if (!matchedRecruiter || !matchedRecruiter.companyId || !selectedCompanyIds.includes(matchedRecruiter.companyId)) return false;
        }
        return true;
      });
  }, [crmDocs, staff, crmActivityFilter, selectedStaffId, selectedDepts, isAllDepts, selectedCompanyIds, isAllCompanies, activeSubTab]);

  const filteredAndSearchedCrm = useMemo(() => {
    const list = displayCrmList;
    const query = debouncedCrmSearch.toLowerCase().trim();

    const filtered = list.filter(doc => {
      if (query) {
        const nameMatch = (doc.recruiterName || '').toLowerCase().includes(query);
        const candidateMatch = (doc.candidateName || '').toLowerCase().includes(query);
        const clientMatch = (doc.clientCompany || '').toLowerCase().includes(query);
        const titleMatch = (doc.jobTitle || '').toLowerCase().includes(query);
        if (!nameMatch && !candidateMatch && !clientMatch && !titleMatch) return false;
      }
      return true;
    });

    // Sort client-side
    return filtered.sort((a, b) => {
      let valA = a[crmSortField];
      let valB = b[crmSortField];

      if (crmSortField === 'timestamp') {
        valA = a.timestamp || a.createdAt || '';
        valB = b.timestamp || b.createdAt || '';
      }

      // Check if they are numbers (or numeric strings)
      const isNumA = typeof valA === 'number' || (valA && !isNaN(valA) && !isNaN(parseFloat(valA)));
      const isNumB = typeof valB === 'number' || (valB && !isNaN(valB) && !isNaN(parseFloat(valB)));

      if (isNumA && isNumB) {
        const numA = Number(valA || 0);
        const numB = Number(valB || 0);
        return crmSortDirection === 'asc' ? numA - numB : numB - numA;
      }

      const strA = String(valA || '').toLowerCase();
      const strB = String(valB || '').toLowerCase();
      const cmp = strA.localeCompare(strB);
      return crmSortDirection === 'asc' ? cmp : -cmp;
    });
  }, [displayCrmList, debouncedCrmSearch, crmSortField, crmSortDirection]);

  // Paginated CRM list
  const crmPageSize = 10;
  const displayCrmChunk = useMemo(() => {
    const startIdx = (crmPage - 1) * crmPageSize;
    return filteredAndSearchedCrm.slice(startIdx, startIdx + crmPageSize);
  }, [filteredAndSearchedCrm, crmPage]);

  const totalCrmPages = useMemo(() => {
    return Math.max(1, Math.ceil(filteredAndSearchedCrm.length / crmPageSize));
  }, [filteredAndSearchedCrm]);

  // Reset CRM page on search/filter change
  useEffect(() => {
    setCrmPage(1);
  }, [crmSearch, selectedDepts, selectedStaffId, crmTimeRange, crmActivityFilter]);

  // Aggregate stats based on selection
  const aggregatedStats = useMemo(() => {
    let inbound = 0;
    let outbound = 0;
    let totalCalls = 0;
    let totalTalkTime = 0;
    let callsOver5Min = 0;
    let callsOver10Min = 0;
    let cvsSent = 0;
    let interviews = 0;
    let jobsTaken = 0;

    // Determine target users to aggregate
    let targetUsers = [];
    if (selectedStaffId !== 'all') {
      targetUsers = staff.filter(s => s.id === selectedStaffId);
    } else {
      targetUsers = filteredStaffList;
    }

    targetUsers.forEach(s => {
      const data = mockKpiData[s.id] || { inbound: 0, outbound: 0, totalCalls: 0, totalTalkTime: 0, callsOver5Min: 0, callsOver10Min: 0, cvsSent: 0, interviews: 0, jobsTaken: 0 };
      inbound += data.inbound;
      outbound += data.outbound;
      totalCalls += data.totalCalls;
      totalTalkTime += data.totalTalkTime;
      callsOver5Min += data.callsOver5Min;
      callsOver10Min += data.callsOver10Min;
      cvsSent += data.cvsSent;
      interviews += data.interviews;
      jobsTaken += data.jobsTaken;
    });

    return {
      inbound,
      outbound,
      totalCalls,
      totalTalkTime,
      callsOver5Min,
      callsOver10Min,
      cvsSent,
      interviews,
      jobsTaken
    };
  }, [mockKpiData, selectedStaffId, filteredStaffList, staff]);

  // Render Title based on filters
  const dashboardSubtitle = useMemo(() => {
    const prefix = timeRange === 'today' ? 'Today' : (timeRange === 'this_week' ? 'This Week' : (timeRange === 'this_month' ? 'This Month' : 'Year to Date'));
    if (selectedStaffId !== 'all') {
      const u = staff.find(s => s.id === selectedStaffId);
      return `${prefix} KPIs for ${u?.fullName || 'User'}`;
    }
    if (!isAllDepts) {
      if (selectedDepts.length === 1) {
        return `${prefix} KPIs for ${selectedDepts[0]} Division`;
      }
      return `${prefix} KPIs for ${selectedDepts.length} Selected Departments`;
    }
    return `${prefix} Group Performance Dashboard`;
  }, [timeRange, selectedStaffId, selectedDepts, isAllDepts, staff]);



  return (
    <div className="tab-pane active" style={{ display: 'flex', flexDirection: 'column', gap: '20px', padding: '16px' }}>
      
      {/* 2. DIRECTORY & COMPANY FILTERS PANEL (COMPACT & BORDERLESS) */}
      {(activeSubTab === 'overview' || activeSubTab === 'performance' || activeSubTab === 'calls' || activeSubTab === 'qandle' || activeSubTab === 'crm_activities') && (
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px',
          backgroundColor: 'var(--bg-secondary)',
          padding: '6px 12px',
          borderRadius: '6px',
          border: '1px solid var(--border-color)',
          marginBottom: '2px',
          marginTop: '-4px'
        }}>
          {/* Left side: Role Badge & Filter Selectors */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', fontWeight: 700, color: 'var(--text-secondary)' }}>
              <Filter size={13} color="var(--primary)" />
              <span>
                {userRole === 'admin' && 'Admin Scope'}
                {userRole === 'director' && 'Director Scope'}
                {userRole === 'manager' && 'Lead Scope'}
                {userRole === 'recruiter' && 'My Scope'}
              </span>
            </div>

            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
              {/* Entity / Department Tree Filter */}
              {(userRole === 'admin' || userRole === 'director' || currentUser?.permissions?.dataScope === 'team') && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ fontSize: '11px', color: 'var(--text-secondary)', fontWeight: 600 }}>Entity / Dept:</span>
                  <CompanyDeptTreeFilter
                    companies={companies}
                    staff={staff}
                    selectedCompanyIds={selectedCompanyIds}
                    selectedDepartments={selectedDepts}
                    onChange={({ companyIds, departments }) => {
                      setSelectedCompanyIds(companyIds);
                      setSelectedDepts(departments);
                      setSelectedStaffId('all'); // reset staff filter when tree selection changes
                    }}
                    placeholder="All Companies & Departments (Consolidated)"
                    compact={true}
                    style={{ width: '280px' }}
                    dropdownWidth="380px"
                  />
                </div>
              )}

              {/* User Filter */}
              {userRole !== 'recruiter' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ fontSize: '11px', color: 'var(--text-secondary)', fontWeight: 600 }}>Staff:</span>
                  <select
                    value={selectedStaffId}
                    onChange={(e) => setSelectedStaffId(e.target.value)}
                    className="select-filter"
                    style={{ padding: '3px 6px', fontSize: '11px', borderRadius: '4px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', color: 'var(--text-primary)', height: '24px' }}
                  >
                    <option value="all">
                      {isAllDepts && isAllCompanies
                        ? 'All Personnel' 
                        : (selectedDepts.length === 1 && isAllCompanies ? `All in ${selectedDepts[0]}` : `All in Filtered Selection (${filteredStaffList.length})`)}
                    </option>
                    {filteredStaffList.map(s => (
                      <option key={s.id} value={s.id}>{s.fullName}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>
          
          {userRole === 'recruiter' && (
            <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
              🔒 Access restricted to personal logs
            </span>
          )}
        </div>
      )}

      {activeSubTab === 'overview' ? (
        isLoading ? (
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '350px', flexDirection: 'column', gap: '16px', backgroundColor: 'var(--bg-card)', borderRadius: '8px', padding: '40px', border: '1px solid var(--border-color)', width: '100%' }}>
            <div style={{
              width: '40px',
              height: '40px',
              borderRadius: '50%',
              border: '4px solid var(--border-color)',
              borderTopColor: 'var(--primary)',
              animation: 'spin 1s linear infinite'
            }}></div>
            <span style={{ fontSize: '13px', color: 'var(--text-secondary)', fontWeight: 600 }}>Loading call statistics & KPIs...</span>
          </div>
        ) : (
          <>
          {/* 1. TOP HEADER & FILTERS */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', borderBottom: '1px solid var(--border-color)', paddingBottom: '6px', marginBottom: '8px' }}>
            <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: 'var(--text-primary)' }}>Recruiter Daily Activity & Overview</h3>

            {/* Global Date Filter Controls */}
            <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
              {/* Sync Now Button */}
              <button
                onClick={handleManualSync}
                disabled={isSyncingAll}
                className="btn-secondary"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '4px 8px',
                  fontSize: '10px',
                  fontWeight: 600,
                  borderRadius: '4px',
                  cursor: isSyncingAll ? 'not-allowed' : 'pointer',
                  opacity: isSyncingAll ? 0.7 : 1
                }}
                title="Trigger immediate sync from Dialpad and Qandle APIs"
              >
                <RefreshCw size={11} style={{ animation: isSyncingAll ? 'spin 1s linear infinite' : 'none' }} />
                <span>{isSyncingAll ? 'Syncing...' : 'Sync Now'}</span>
              </button>

              {/* Classify Calls Button (CRM ca-/ct-/cy- & AI Transcript) */}
              <button
                onClick={handleClassifyCalls}
                disabled={isClassifyingCalls}
                className="btn-secondary"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '4px 8px',
                  fontSize: '10px',
                  fontWeight: 600,
                  borderRadius: '4px',
                  cursor: isClassifyingCalls ? 'not-allowed' : 'pointer',
                  opacity: isClassifyingCalls ? 0.7 : 1,
                  color: 'rgb(124, 58, 237)',
                  backgroundColor: 'rgba(139, 92, 246, 0.08)',
                  borderColor: 'rgba(139, 92, 246, 0.25)'
                }}
                title="Check call numbers in CRM (Candidate ca-, Contact ct-, Company cy-) & AI transcripts for unmatched numbers"
              >
                <Sparkles size={11} style={{ animation: isClassifyingCalls ? 'spin 1s linear infinite' : 'none' }} />
                <span>{isClassifyingCalls ? 'Classifying...' : 'Classify CRM & AI'}</span>
              </button>

              {/* Sync Paul Seth's 10-Day Transcripts to OneDrive */}
              <button
                onClick={handleExportPaulTranscriptsToOneDrive}
                disabled={isExportingOneDrive}
                className="btn-secondary"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '4px 8px',
                  fontSize: '10px',
                  fontWeight: 600,
                  borderRadius: '4px',
                  cursor: isExportingOneDrive ? 'not-allowed' : 'pointer',
                  opacity: isExportingOneDrive ? 0.7 : 1,
                  color: 'rgb(2, 132, 199)',
                  backgroundColor: 'rgba(2, 132, 199, 0.08)',
                  borderColor: 'rgba(2, 132, 199, 0.25)'
                }}
                title="Download all Dialpad call transcripts for Paul Seth from the last 10 days and save to OneDrive (/Transcripts) for OpenAI Dot"
              >
                <FolderDown size={11} style={{ animation: isExportingOneDrive ? 'spin 1s linear infinite' : 'none' }} />
                <span>{isExportingOneDrive ? 'Syncing...' : "📁 Paul's OneDrive Transcripts"}</span>
              </button>

              <div style={{ display: 'flex', gap: '4px', backgroundColor: 'var(--bg-secondary)', padding: '2px', borderRadius: '4px', border: '1px solid var(--border-color)', flexWrap: 'wrap' }}>
                {[
                  { id: 'today', label: 'Today' },
                  { id: 'yesterday', label: 'Yesterday' },
                  { id: 'day_before', label: 'Day Before' },
                  { id: 'this_prediction_week', label: 'This Week (Fri-Thu)' },
                  { id: 'prev_prediction_week', label: 'Prev Week (Fri-Thu)' },
                  { id: 'custom', label: 'Custom' }
                ].map(btn => (
                  <button
                    key={btn.id}
                    onClick={() => setOverviewTimeRange(btn.id)}
                    className="btn-secondary"
                    style={{
                      padding: '4px 8px',
                      fontSize: '10px',
                      border: 'none',
                      backgroundColor: overviewTimeRange === btn.id ? 'var(--primary)' : 'transparent',
                      color: overviewTimeRange === btn.id ? 'white' : 'var(--text-secondary)',
                      fontWeight: 600,
                      borderRadius: '3px'
                    }}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>

              {overviewTimeRange === 'custom' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', backgroundColor: 'var(--bg-secondary)', padding: '2px 6px', borderRadius: '4px', border: '1px solid var(--border-color)' }}>
                  <input
                    type="date"
                    value={overviewCustomStartDate}
                    onChange={(e) => setOverviewCustomStartDate(e.target.value)}
                    className="form-input"
                    style={{ fontSize: '10px', height: '22px', padding: '1px 3px', width: '100px' }}
                  />
                  <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>to</span>
                  <input
                    type="date"
                    value={overviewCustomEndDate}
                    onChange={(e) => setOverviewCustomEndDate(e.target.value)}
                    className="form-input"
                    style={{ fontSize: '10px', height: '22px', padding: '1px 3px', width: '100px' }}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Quota Exceeded Alert Banner */}
          {isQuotaExceeded && (
            <div style={{
              backgroundColor: '#fef2f2',
              border: '1px solid #fca5a5',
              borderRadius: '6px',
              padding: '10px 14px',
              marginBottom: '10px',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              color: '#991b1b',
              fontSize: '12px',
              lineHeight: '1.4'
            }}>
              <AlertCircle size={18} style={{ color: '#dc2626', flexShrink: 0 }} />
              <div style={{ flex: 1 }}>
                <strong>Firestore Daily Quota Limit Reached (RESOURCE_EXHAUSTED)</strong>: The database daily read quota was exceeded during morning call ingestion. The dashboard is currently displaying offline/cached data. Live operations will automatically resume when Google Cloud resets the daily quota (or upon upgrading to the Firebase Blaze plan in Firebase Console).
              </div>
              <button
                onClick={() => setIsQuotaExceeded(false)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#991b1b',
                  cursor: 'pointer',
                  fontSize: '16px',
                  fontWeight: 'bold',
                  padding: '0 4px'
                }}
                title="Dismiss"
              >
                ×
              </button>
            </div>
          )}

          {/* Empty Today Fallback Banner */}
          {overviewTimeRange === 'today' && !isLoading && overviewStats.totalCalls === 0 && (
            <div style={{
              backgroundColor: '#eff6ff',
              border: '1px solid #bfdbfe',
              borderRadius: '6px',
              padding: '8px 14px',
              marginBottom: '10px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              color: '#1e40af',
              fontSize: '12px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Info size={16} style={{ color: '#2563eb', flexShrink: 0 }} />
                <span>No call or KPI records yet for <strong>Today</strong>. Click <strong>View Yesterday</strong> to inspect the latest completed day's activity (1,700+ calls recorded).</span>
              </div>
              <button
                onClick={() => setOverviewTimeRange('yesterday')}
                style={{
                  padding: '4px 10px',
                  backgroundColor: '#2563eb',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '4px',
                  fontSize: '11px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                View Yesterday
              </button>
            </div>
          )}

          {/* 2. SUMMARY CARDS GRID (CONSOLIDATED & COMPACT) */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(100px, 1fr))',
            gap: '8px',
            marginTop: '8px',
            marginBottom: '8px'
          }}>
            <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
              <span style={{ fontSize: '9px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em', whiteSpace: 'nowrap' }}>Calls</span>
              <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--text-primary)', marginTop: '2px' }}>{overviewStats.totalCalls}</div>
            </div>

            <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
              <span style={{ fontSize: '9px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em', whiteSpace: 'nowrap' }}>Connected</span>
              <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--success)', marginTop: '2px' }}>{overviewStats.connectRate}%</div>
            </div>

            <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
              <span style={{ fontSize: '9px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em', whiteSpace: 'nowrap' }}>Avg Talk Time</span>
              <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--text-primary)', marginTop: '2px' }}>{Math.floor(overviewStats.avgTalkTime / 60)}m {overviewStats.avgTalkTime % 60}s</div>
            </div>

            <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
              <span style={{ fontSize: '9px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em', whiteSpace: 'nowrap' }}>CVs Shared</span>
              <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--text-primary)', marginTop: '2px' }}>{overviewStats.totalCvsSent}</div>
            </div>

            <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
              <span style={{ fontSize: '9px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em', whiteSpace: 'nowrap' }}>Spec CVs</span>
              <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--text-primary)', marginTop: '2px' }}>{overviewStats.totalSpeculativeCvs}</div>
            </div>

            <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
              <span style={{ fontSize: '9px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em', whiteSpace: 'nowrap' }}>Interviews</span>
              <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--primary)', marginTop: '2px' }}>{overviewStats.totalInterviews}</div>
            </div>

            <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
              <span style={{ fontSize: '9px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em', whiteSpace: 'nowrap' }}>Opportunities</span>
              <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--success)', marginTop: '2px' }}>{overviewStats.totalOpportunities}</div>
            </div>

            <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
              <span style={{ fontSize: '9px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em', whiteSpace: 'nowrap' }}>Vacancies</span>
              <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--warning)', marginTop: '2px' }}>{overviewStats.totalJobsTaken}</div>
            </div>

            <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
              <span style={{ fontSize: '9px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em', whiteSpace: 'nowrap' }}>Placements</span>
              <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--success)', marginTop: '2px' }}>{overviewStats.totalPlacements}</div>
            </div>
          </div>

          {/* 3. RECRUITER PERFORMANCE CARD */}
          <div style={{ backgroundColor: 'var(--bg-secondary)', borderRadius: '12px', border: '1px solid var(--border-color)', padding: '16px', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', overflow: 'hidden' }}>
            <h3 style={{ margin: '0 0 12px 0', fontSize: '14px', fontWeight: 700, color: 'var(--text-primary)' }}>Recruiter Performance</h3>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)', textTransform: 'uppercase', fontSize: '10px', fontWeight: 700 }}>
                    {[
                      { id: 'recruiter', label: 'Recruiter' },
                      { id: 'calls', label: 'Calls' },
                      { id: 'connected', label: 'Conn' },
                      { id: 'client', label: 'Client' },
                      { id: 'candidate', label: 'Cand' },
                      { id: 'talk', label: 'Talk' },
                      { id: 'prd', label: 'Prd' },
                      { id: 'in', label: 'In' },
                      { id: 'out', label: 'Out' },
                      { id: 'lastCall', label: 'Last Call' },
                      { id: 'over5m', label: '5m+' },
                      { id: 'over10m', label: '10m+' },
                      { id: 'cvsSent', label: 'CVs Shared' },
                      { id: 'speculativeCvs', label: 'Spec CVs' },
                      { id: 'interviews', label: 'Interviews' },
                      { id: 'opportunities', label: 'Opps' },
                      { id: 'jobsTaken', label: 'Vacancies' },
                      { id: 'placementsCount', label: 'Placements' }
                    ].map(col => (
                      <th
                        key={col.id}
                        onClick={() => {
                          if (overviewSortField === col.id) {
                            setOverviewSortAsc(!overviewSortAsc);
                          } else {
                            setOverviewSortField(col.id);
                            setOverviewSortAsc(false);
                          }
                        }}
                        style={{
                          textAlign: col.id === 'recruiter' ? 'left' : 'center',
                          padding: '6px 8px',
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                          userSelect: 'none'
                        }}
                      >
                        {col.label} {overviewSortField === col.id ? (overviewSortAsc ? '▲' : '▼') : ''}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sortedRecruiterRows.length === 0 ? (
                    <tr>
                      <td colSpan={18} style={{ textAlign: 'center', padding: '16px', color: 'var(--text-muted)' }}>
                        No recruiters match the filter criteria or date range.
                      </td>
                    </tr>
                  ) : (
                    sortedRecruiterRows.map(row => (
                      <tr key={row.staff.id} style={{ borderBottom: '1px solid var(--border-color)', transition: 'background-color 0.2s' }}>
                        <td style={{ padding: '6px 8px', fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>
                          {row.staff.fullName || row.staff.full_name}
                        </td>
                        <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                          {renderClickableCount(row.calls, row.staff.id, row.staff.fullName || row.staff.full_name, 'all', 'var(--text-primary)')}
                        </td>
                        <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                          {renderClickableCount(row.connected, row.staff.id, row.staff.fullName || row.staff.full_name, 'connected', 'var(--success)')}
                        </td>
                        <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                          {renderClickableCount(row.clientCalls, row.staff.id, row.staff.fullName || row.staff.full_name, 'client', 'var(--text-primary)')}
                        </td>
                        <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                          {renderClickableCount(row.candidateCalls, row.staff.id, row.staff.fullName || row.staff.full_name, 'candidate', 'var(--text-primary)')}
                        </td>
                        <td style={{ padding: '6px 8px', textAlign: 'center', fontWeight: 600 }}>
                          {Math.floor(row.talkTimeSeconds / 60)}m {row.talkTimeSeconds % 60}s
                        </td>
                        <td style={{ padding: '6px 8px', textAlign: 'center', color: 'var(--primary)', fontWeight: 600 }}>
                          {Math.floor(row.qandleProductiveSeconds / 3600)}h {Math.floor((row.qandleProductiveSeconds % 3600) / 60)}m
                        </td>
                        <td style={{ padding: '6px 8px', textAlign: 'center' }}>{row.qandleArrival}</td>
                        <td style={{ padding: '6px 8px', textAlign: 'center' }}>{row.qandleLeft}</td>
                        <td style={{ padding: '6px 8px', textAlign: 'center', fontWeight: 600, color: 'var(--text-secondary)' }}>{row.lastCallTime}</td>
                        <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                          {renderClickableCount(row.over5m, row.staff.id, row.staff.fullName || row.staff.full_name, 'over5m', 'var(--text-primary)')}
                        </td>
                        <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                          {renderClickableCount(row.over10m, row.staff.id, row.staff.fullName || row.staff.full_name, 'over10m', 'var(--text-primary)')}
                        </td>
                        <td style={{ padding: '6px 8px', textAlign: 'center', fontWeight: 700, color: 'var(--text-primary)' }}>
                          {row.cvsSent}
                        </td>
                        <td style={{ padding: '6px 8px', textAlign: 'center', fontWeight: 700, color: 'var(--text-primary)' }}>
                          {row.speculativeCvs}
                        </td>
                        <td style={{ padding: '6px 8px', textAlign: 'center', fontWeight: 700, color: 'var(--primary)' }}>
                          {row.interviews}
                        </td>
                        <td style={{ padding: '6px 8px', textAlign: 'center', fontWeight: 700, color: 'var(--success)' }}>
                          {row.opportunities}
                        </td>
                        <td style={{ padding: '6px 8px', textAlign: 'center', fontWeight: 700, color: 'var(--warning)' }}>
                          {row.jobsTaken}
                        </td>
                        <td style={{ padding: '6px 8px', textAlign: 'center', fontWeight: 700, color: 'var(--success)' }}>
                          {row.placementsCount}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* 4. RECRUITER ACTIVITY HEATMAP */}
          <div style={{ backgroundColor: 'var(--bg-secondary)', borderRadius: '12px', border: '1px solid var(--border-color)', padding: '20px', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', overflow: 'hidden' }}>
            <h3 style={{ margin: '0 0 16px 0', fontSize: '15px', fontWeight: 700, color: 'var(--text-primary)' }}>
              Recruiter Activity Heatmap ({overviewStats.earliestHour || 8}:00 to {overviewStats.latestHour || 18}:59)
            </h3>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)', textTransform: 'uppercase', fontSize: '11px', fontWeight: 700 }}>
                    <th style={{ textAlign: 'left', padding: '10px 12px', minWidth: '150px' }}>Recruiter</th>
                    <th style={{ textAlign: 'center', padding: '10px 12px' }}>Prod</th>
                    <th style={{ textAlign: 'center', padding: '10px 12px' }}>In</th>
                    <th style={{ textAlign: 'center', padding: '10px 12px' }}>Out</th>
                    {Array.from({ length: ((overviewStats.latestHour || 18) - (overviewStats.earliestHour || 8) + 1) }, (_, i) => (overviewStats.earliestHour || 8) + i).map(hr => (
                      <th key={hr} style={{ textAlign: 'center', padding: '10px 6px', width: '40px' }}>{String(hr).padStart(2, '0')}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sortedRecruiterRows.length === 0 ? (
                    <tr>
                      <td colSpan={4 + ((overviewStats.latestHour || 18) - (overviewStats.earliestHour || 8) + 1)} style={{ textAlign: 'center', padding: '24px', color: 'var(--text-muted)' }}>
                        No recruiters found.
                      </td>
                    </tr>
                  ) : (
                    sortedRecruiterRows.map(row => (
                      <tr key={row.staff.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                        <td style={{ padding: '12px', fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>
                          {row.staff.fullName || row.staff.full_name}
                        </td>
                        <td style={{ padding: '12px', textAlign: 'center', fontWeight: 600, color: 'var(--primary)' }}>
                          {Math.floor(row.qandleProductiveSeconds / 3600)}h {Math.floor((row.qandleProductiveSeconds % 3600) / 60)}m
                        </td>
                        <td style={{ padding: '12px', textAlign: 'center', fontSize: '12px' }}>{row.qandleArrival}</td>
                        <td style={{ padding: '12px', textAlign: 'center', fontSize: '12px' }}>{row.qandleLeft}</td>
                        {Array.from({ length: ((overviewStats.latestHour || 18) - (overviewStats.earliestHour || 8) + 1) }, (_, i) => (overviewStats.earliestHour || 8) + i).map(hr => {
                          const callsInHour = row.hourlyCalls[hr] || 0;
                          
                          let bg = 'transparent';
                          let textCol = 'var(--text-secondary)';
                          let fontWt = 'normal';
                          
                          if (callsInHour === 1) {
                            bg = 'rgba(147, 51, 234, 0.1)';
                            textCol = 'var(--text-primary)';
                          } else if (callsInHour >= 2 && callsInHour <= 3) {
                            bg = 'rgba(147, 51, 234, 0.25)';
                            textCol = 'var(--text-primary)';
                            fontWt = 'bold';
                          } else if (callsInHour >= 4 && callsInHour <= 5) {
                            bg = 'rgba(147, 51, 234, 0.5)';
                            textCol = '#fff';
                            fontWt = 'bold';
                          } else if (callsInHour >= 6) {
                            bg = 'var(--primary)';
                            textCol = '#fff';
                            fontWt = 'bold';
                          }

                          return (
                            <td
                              key={hr}
                              style={{
                                textAlign: 'center',
                                padding: '10px 4px',
                                backgroundColor: bg,
                                color: textCol,
                                fontWeight: fontWt,
                                borderRadius: '4px',
                                transition: 'all 0.2s'
                              }}
                            >
                              {callsInHour || '-'}
                            </td>
                          );
                        })}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* 5. SCOREBOARD & VISUALIZATIONS ROW */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '20px' }}>
            
            {/* Scorecard Box */}
            <div style={{ backgroundColor: 'var(--bg-secondary)', borderRadius: '12px', border: '1px solid var(--border-color)', padding: '20px', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: 'var(--text-primary)' }}>Overview Statistics</h3>
              
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '12px' }}>
                <div style={{ padding: '10px', backgroundColor: 'rgba(255,255,255,0.02)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>TOTAL CALLS</div>
                  <div style={{ fontSize: '18px', fontWeight: 700, margin: '4px 0', color: 'var(--text-primary)' }}>{overviewStats.totalCalls}</div>
                  <div style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>{overviewStats.outboundCount} Out • {overviewStats.inboundCount} In</div>
                </div>

                <div style={{ padding: '10px', backgroundColor: 'rgba(255,255,255,0.02)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>CONNECT RATE</div>
                  <div style={{ fontSize: '18px', fontWeight: 700, margin: '4px 0', color: 'var(--success)' }}>{overviewStats.connectRate}%</div>
                  <div style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>Avg call success</div>
                </div>

                <div style={{ padding: '10px', backgroundColor: 'rgba(255,255,255,0.02)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>AVG TALK TIME</div>
                  <div style={{ fontSize: '18px', fontWeight: 700, margin: '4px 0', color: 'var(--text-primary)' }}>
                    {Math.floor(overviewStats.avgTalkTime / 60)}m {overviewStats.avgTalkTime % 60}s
                  </div>
                  <div style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>Per successful call</div>
                </div>

                <div style={{ padding: '10px', backgroundColor: 'rgba(255,255,255,0.02)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>CRM PLACEMENTS</div>
                  <div style={{ fontSize: '18px', fontWeight: 700, margin: '4px 0', color: 'var(--primary)' }}>
                    {placements.filter(p => {
                      const { start, end } = overviewDateRangeWindow;
                      return p.date && p.date >= start && p.date <= end;
                    }).length}
                  </div>
                  <div style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>From Recruitly records</div>
                </div>

                <div style={{ padding: '10px', backgroundColor: 'rgba(255,255,255,0.02)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>MINS+ CALLS ({"\u2265 5M"})</div>
                  <div style={{ fontSize: '18px', fontWeight: 700, margin: '4px 0', color: 'var(--primary)' }}>{overviewStats.totalOver5m}</div>
                  <div style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>Long conversations</div>
                </div>

                <div style={{ padding: '10px', backgroundColor: 'rgba(255,255,255,0.02)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>PEAK ACTIVITY HOUR</div>
                  <div style={{ fontSize: '18px', fontWeight: 700, margin: '4px 0', color: 'var(--text-primary)' }}>{overviewStats.peakHour}</div>
                  <div style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>With {overviewStats.peakCalls} calls</div>
                </div>
              </div>
            </div>

            {/* Hourly Activity Visualization */}
            <div style={{ backgroundColor: 'var(--bg-secondary)', borderRadius: '12px', border: '1px solid var(--border-color)', padding: '20px', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
              <h3 style={{ margin: '0 0 16px 0', fontSize: '15px', fontWeight: 700, color: 'var(--text-primary)' }}>Hourly Activity</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {Array.from({ length: ((overviewStats.latestHour || 18) - (overviewStats.earliestHour || 8) + 1) }, (_, i) => (overviewStats.earliestHour || 8) + i).map(hr => {
                  const calls = overviewStats.globalHourlyCalls[hr] || 0;
                  const maxCalls = Math.max(1, ...Array.from({ length: ((overviewStats.latestHour || 18) - (overviewStats.earliestHour || 8) + 1) }, (_, i) => overviewStats.globalHourlyCalls[(overviewStats.earliestHour || 8) + i] || 0));
                  const pct = (calls / maxCalls) * 100;
                  
                  return (
                    <div key={hr} style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                      <span style={{ fontSize: '12px', width: '20px', fontWeight: 600, color: 'var(--text-secondary)' }}>{String(hr).padStart(2, '0')}</span>
                      <div style={{ flex: 1, backgroundColor: 'rgba(255,255,255,0.05)', height: '14px', borderRadius: '4px', overflow: 'hidden' }}>
                        <div style={{ width: `${pct}%`, backgroundColor: 'var(--primary)', height: '100%', transition: 'width 0.4s ease-out' }}></div>
                      </div>
                      <span style={{ fontSize: '12px', width: '24px', textAlign: 'right', fontWeight: 700, color: 'var(--text-primary)' }}>{calls}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 6. CHARTS ROW */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '20px' }}>
            {/* Call Status Donut */}
            <div style={{ backgroundColor: 'var(--bg-secondary)', borderRadius: '12px', border: '1px solid var(--border-color)', padding: '20px', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
              <h3 style={{ margin: '0 0 16px 0', width: '100%', fontSize: '15px', fontWeight: 700, color: 'var(--text-primary)', textAlign: 'left' }}>Call Status</h3>
              <div style={{ display: 'flex', alignItems: 'center', gap: '20px', width: '100%', justifyContent: 'center', flexWrap: 'wrap' }}>
                <div style={{ width: '120px', height: '120px' }}>
                  {(() => {
                    const statusEntries = Object.entries(overviewStats.callStatusCounts).filter(([_, count]) => count > 0);
                    const total = statusEntries.reduce((sum, [_, count]) => sum + count, 0);
                    
                    if (total === 0) {
                      return (
                        <svg viewBox="0 0 100 100" style={{ width: '100%', height: '100%' }}>
                          <circle cx="50" cy="50" r="40" stroke="rgba(255,255,255,0.05)" strokeWidth="12" fill="transparent" />
                          <text x="50" y="55" textAnchor="middle" fontSize="10" fill="var(--text-muted)" fontWeight="bold">NO DATA</text>
                        </svg>
                      );
                    }

                    const palette = ['var(--primary)', '#10b981', '#f59e0b', '#ef4444', '#3b82f6', '#8b5cf6'];
                    let accumulatedPercent = 0;
                    const r = 38;
                    const circumference = 2 * Math.PI * r;

                    return (
                      <svg viewBox="0 0 100 100" style={{ width: '100%', height: '100%' }}>
                        <circle cx="50" cy="50" r={r} stroke="rgba(255,255,255,0.02)" strokeWidth="12" fill="transparent" />
                        {statusEntries.map(([status, count], idx) => {
                          const percent = (count / total) * 100;
                          const strokeDasharray = `${circumference}`;
                          const strokeDashoffset = circumference - (percent / 100) * circumference;
                          const rotation = (accumulatedPercent / 100) * 360 - 90;
                          accumulatedPercent += percent;
                          const color = palette[idx % palette.length];

                          return (
                            <circle
                              key={status}
                              cx="50"
                              cy="50"
                              r={r}
                              stroke={color}
                              strokeWidth="12"
                              fill="transparent"
                              strokeDasharray={strokeDasharray}
                              strokeDashoffset={strokeDashoffset}
                              transform={`rotate(${rotation} 50 50)`}
                              style={{ transition: 'stroke-dashoffset 0.5s ease-in-out' }}
                            />
                          );
                        })}
                        <text x="50" y="55" textAnchor="middle" fontSize="14" fill="var(--text-primary)" fontWeight="800">
                          {total}
                        </text>
                      </svg>
                    );
                  })()}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', minWidth: '120px' }}>
                  {Object.entries(overviewStats.callStatusCounts).filter(([_, count]) => count > 0).map(([status, count], idx) => {
                    const total = Object.values(overviewStats.callStatusCounts).reduce((a, b) => a + b, 0);
                    const percent = Math.round((count / total) * 100);
                    const palette = ['var(--primary)', '#10b981', '#f59e0b', '#ef4444', '#3b82f6', '#8b5cf6'];
                    const color = palette[idx % palette.length];
                    return (
                      <div key={status} style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' }}>
                        <span style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: color, display: 'inline-block' }}></span>
                        <span style={{ color: 'var(--text-secondary)', flex: 1 }}>{status}</span>
                        <span style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{percent}%</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Call Direction Donut */}
            <div style={{ backgroundColor: 'var(--bg-secondary)', borderRadius: '12px', border: '1px solid var(--border-color)', padding: '20px', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
              <h3 style={{ margin: '0 0 16px 0', width: '100%', fontSize: '15px', fontWeight: 700, color: 'var(--text-primary)', textAlign: 'left' }}>Direction</h3>
              <div style={{ display: 'flex', alignItems: 'center', gap: '20px', width: '100%', justifyContent: 'center', flexWrap: 'wrap' }}>
                <div style={{ width: '120px', height: '120px' }}>
                  {(() => {
                    const total = overviewStats.outboundCount + overviewStats.inboundCount;
                    if (total === 0) {
                      return (
                        <svg viewBox="0 0 100 100" style={{ width: '100%', height: '100%' }}>
                          <circle cx="50" cy="50" r="40" stroke="rgba(255,255,255,0.05)" strokeWidth="12" fill="transparent" />
                          <text x="50" y="55" textAnchor="middle" fontSize="10" fill="var(--text-muted)" fontWeight="bold">NO DATA</text>
                        </svg>
                      );
                    }

                    const r = 38;
                    const circumference = 2 * Math.PI * r;
                    const outboundPct = (overviewStats.outboundCount / total) * 100;
                    const inboundPct = (overviewStats.inboundCount / total) * 100;

                    const outboundOffset = circumference - (outboundPct / 100) * circumference;
                    const inboundOffset = circumference - (inboundPct / 100) * circumference;

                    return (
                      <svg viewBox="0 0 100 100" style={{ width: '100%', height: '100%' }}>
                        <circle cx="50" cy="50" r={r} stroke="rgba(255,255,255,0.02)" strokeWidth="12" fill="transparent" />
                        {overviewStats.outboundCount > 0 && (
                          <circle
                            cx="50"
                            cy="50"
                            r={r}
                            stroke="var(--primary)"
                            strokeWidth="12"
                            fill="transparent"
                            strokeDasharray={circumference}
                            strokeDashoffset={outboundOffset}
                            transform="rotate(-90 50 50)"
                            style={{ transition: 'stroke-dashoffset 0.5s ease-in-out' }}
                          />
                        )}
                        {overviewStats.inboundCount > 0 && (
                          <circle
                            cx="50"
                            cy="50"
                            r={r}
                            stroke="#10b981"
                            strokeWidth="12"
                            fill="transparent"
                            strokeDasharray={circumference}
                            strokeDashoffset={inboundOffset}
                            transform={`rotate(${(outboundPct / 100) * 360 - 90} 50 50)`}
                            style={{ transition: 'stroke-dashoffset 0.5s ease-in-out' }}
                          />
                        )}
                        <text x="50" y="55" textAnchor="middle" fontSize="14" fill="var(--text-primary)" fontWeight="800">
                          {total}
                        </text>
                      </svg>
                    );
                  })()}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', minWidth: '120px' }}>
                  {overviewStats.outboundCount > 0 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' }}>
                      <span style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: 'var(--primary)', display: 'inline-block' }}></span>
                      <span style={{ color: 'var(--text-secondary)', flex: 1 }}>Outbound</span>
                      <span style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                        {Math.round((overviewStats.outboundCount / (overviewStats.outboundCount + overviewStats.inboundCount)) * 100)}%
                      </span>
                    </div>
                  )}
                  {overviewStats.inboundCount > 0 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' }}>
                      <span style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: '#10b981', display: 'inline-block' }}></span>
                      <span style={{ color: 'var(--text-secondary)', flex: 1 }}>Inbound</span>
                      <span style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                        {Math.round((overviewStats.inboundCount / (overviewStats.outboundCount + overviewStats.inboundCount)) * 100)}%
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </>
      )) : activeSubTab === 'performance' ? (
        isLoading ? (
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '350px', flexDirection: 'column', gap: '16px', backgroundColor: 'var(--bg-card)', borderRadius: '8px', padding: '40px', border: '1px solid var(--border-color)', width: '100%' }}>
            <div style={{
              width: '40px',
              height: '40px',
              borderRadius: '50%',
              border: '4px solid var(--border-color)',
              borderTopColor: 'var(--primary)',
              animation: 'spin 1s linear infinite'
            }}></div>
            <span style={{ fontSize: '13px', color: 'var(--text-secondary)', fontWeight: 600 }}>Loading performance scorecard...</span>
          </div>
        ) : (
          <>
          {/* 1. TOP HEADER & PERFORMANCE ALERTS */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', borderBottom: '1px solid var(--border-color)', paddingBottom: '6px', marginBottom: '8px' }}>
            <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: 'var(--text-primary)' }}>Performance & Activity Scorecard</h3>

            {/* Global Time Filter Controls */}
            <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: '4px', backgroundColor: 'var(--bg-secondary)', padding: '2px', borderRadius: '4px', border: '1px solid var(--border-color)' }}>
                {[
                  { id: 'today', label: 'Today' },
                  { id: 'this_week', label: 'This Week' },
                  { id: 'this_month', label: 'This Month' },
                  { id: 'ytd', label: 'Year to Date' },
                  { id: 'custom', label: 'Custom' }
                ].map(btn => (
                  <button
                    key={btn.id}
                    onClick={() => setTimeRange(btn.id)}
                    className="btn-secondary"
                    style={{
                      padding: '4px 8px',
                      fontSize: '10px',
                      border: 'none',
                      backgroundColor: timeRange === btn.id ? 'var(--primary)' : 'transparent',
                      color: timeRange === btn.id ? 'white' : 'var(--text-secondary)',
                      fontWeight: 600,
                      borderRadius: '3px'
                    }}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>

              {timeRange === 'custom' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', backgroundColor: 'var(--bg-secondary)', padding: '2px 6px', borderRadius: '4px', border: '1px solid var(--border-color)' }}>
                  <input
                    type="date"
                    value={customStartDate}
                    onChange={(e) => setCustomStartDate(e.target.value)}
                    className="form-input"
                    style={{ fontSize: '10px', height: '22px', padding: '1px 3px', width: '100px' }}
                  />
                  <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>to</span>
                  <input
                    type="date"
                    value={customEndDate}
                    onChange={(e) => setCustomEndDate(e.target.value)}
                    className="form-input"
                    style={{ fontSize: '10px', height: '22px', padding: '1px 3px', width: '100px' }}
                  />
                </div>
              )}
            </div>
          </div>

          {/* 3. PERFORMANCE STATS CARDS (DIALPAD & RECRUITLY SPLIT - COMPACT) */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px', marginBottom: '10px' }}>
            
            {/* Card 1: Dialpad Call Count */}
            <div className="card" style={{ padding: '8px 12px', borderRadius: '6px', border: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div style={{ padding: '8px', borderRadius: '6px', backgroundColor: 'rgba(59, 130, 246, 0.1)', color: 'var(--primary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Phone size={16} />
              </div>
              <div>
                <span style={{ fontSize: '10px', color: 'var(--text-secondary)', display: 'block', fontWeight: 600 }}>Dialpad Calls</span>
                <h3 style={{ margin: '2px 0 0 0', fontSize: '16px', fontWeight: 750 }}>{aggregatedStats.totalCalls}</h3>
                <span style={{ fontSize: '9px', color: 'var(--text-muted)' }}>
                  {aggregatedStats.inbound} In / {aggregatedStats.outbound} Out
                </span>
              </div>
            </div>

            {/* Card 2: Phone Talk Time */}
            <div className="card" style={{ padding: '8px 12px', borderRadius: '6px', border: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div style={{ padding: '8px', borderRadius: '6px', backgroundColor: 'rgba(16, 185, 129, 0.1)', color: 'var(--success)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Clock size={16} />
              </div>
              <div>
                <span style={{ fontSize: '10px', color: 'var(--text-secondary)', display: 'block', fontWeight: 600 }}>Total Duration</span>
                <h3 style={{ margin: '2px 0 0 0', fontSize: '16px', fontWeight: 750 }}>{formatDuration(aggregatedStats.totalTalkTime)}</h3>
                <span style={{ fontSize: '9px', color: 'var(--text-muted)' }}>
                  Avg {formatDuration(Math.round(aggregatedStats.totalTalkTime / (aggregatedStats.totalCalls || 1)))}/call
                </span>
              </div>
            </div>

            {/* Card 3: Quality Calls */}
            <div className="card" style={{ padding: '8px 12px', borderRadius: '6px', border: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div style={{ padding: '8px', borderRadius: '6px', backgroundColor: 'rgba(245, 158, 11, 0.1)', color: 'var(--warning)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <TrendingUp size={16} />
              </div>
              <div>
                <span style={{ fontSize: '10px', color: 'var(--text-secondary)', display: 'block', fontWeight: 600 }}>Quality Calls</span>
                <h3 style={{ margin: '2px 0 0 0', fontSize: '16px', fontWeight: 750 }}>{aggregatedStats.callsOver5Min}</h3>
                <span style={{ fontSize: '9px', color: 'var(--text-muted)' }}>
                  {aggregatedStats.callsOver5Min} &gt; 5m / {aggregatedStats.callsOver10Min} &gt; 10m
                </span>
              </div>
            </div>

            {/* Card 4: CRM Activity */}
            <div className="card" style={{ padding: '8px 12px', borderRadius: '6px', border: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div style={{ padding: '8px', borderRadius: '6px', backgroundColor: 'rgba(236, 72, 153, 0.1)', color: '#ec4899', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Briefcase size={16} />
              </div>
              <div>
                <span style={{ fontSize: '10px', color: 'var(--text-secondary)', display: 'block', fontWeight: 600 }}>CRM Activities</span>
                <h3 style={{ margin: '2px 0 0 0', fontSize: '16px', fontWeight: 750 }}>{aggregatedStats.cvsSent} / {aggregatedStats.interviews}</h3>
                <span style={{ fontSize: '9px', color: 'var(--text-muted)' }}>
                  {aggregatedStats.cvsSent} CVs / {aggregatedStats.interviews} Int / {aggregatedStats.jobsTaken} Vac
                </span>
              </div>
            </div>

          </div>

      {/* 4. LEADERBOARD AND TEAM COMPARISON SECTION */}
      {userRole !== 'recruiter' && (
        <>
          <div className="card" style={{ padding: '20px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Users size={18} color="var(--primary)" />
              <h4 style={{ margin: 0, fontSize: '14px', fontWeight: 700 }}>Recruiter Activity Leaderboard</h4>
            </div>
            <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
              Click column headers to sort {kpiLastRefreshed && `• Last refreshed at ${kpiLastRefreshed}`}
            </span>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table className="table" style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '2px solid var(--border-color)', userSelect: 'none' }}>
                  <th 
                    onClick={() => handlePerfSort('recruiter')} 
                    style={{ padding: '10px', cursor: 'pointer', transition: 'color 0.2s' }}
                    onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                    onMouseLeave={(e) => e.currentTarget.style.color = ''}
                  >
                    Recruiter{renderPerfSortIndicator('recruiter')}
                  </th>
                  <th 
                    onClick={() => handlePerfSort('division')} 
                    style={{ cursor: 'pointer', transition: 'color 0.2s' }}
                    onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                    onMouseLeave={(e) => e.currentTarget.style.color = ''}
                  >
                    Division{renderPerfSortIndicator('division')}
                  </th>
                  <th 
                    onClick={() => handlePerfSort('totalCalls')} 
                    style={{ textAlign: 'center', cursor: 'pointer', transition: 'color 0.2s' }}
                    onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                    onMouseLeave={(e) => e.currentTarget.style.color = ''}
                  >
                    Total Calls{renderPerfSortIndicator('totalCalls')}
                  </th>
                  <th 
                    onClick={() => handlePerfSort('totalTalkTime')} 
                    style={{ textAlign: 'center', cursor: 'pointer', transition: 'color 0.2s' }}
                    onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                    onMouseLeave={(e) => e.currentTarget.style.color = ''}
                  >
                    Talk Time{renderPerfSortIndicator('totalTalkTime')}
                  </th>
                  <th 
                    onClick={() => handlePerfSort('callsOver5Min')} 
                    style={{ textAlign: 'center', cursor: 'pointer', transition: 'color 0.2s' }}
                    onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                    onMouseLeave={(e) => e.currentTarget.style.color = ''}
                  >
                    Calls &gt; 5m{renderPerfSortIndicator('callsOver5Min')}
                  </th>
                  <th 
                    onClick={() => handlePerfSort('cvsSent')} 
                    style={{ textAlign: 'center', cursor: 'pointer', transition: 'color 0.2s' }}
                    onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                    onMouseLeave={(e) => e.currentTarget.style.color = ''}
                  >
                    CVs Sent{renderPerfSortIndicator('cvsSent')}
                  </th>
                  <th 
                    onClick={() => handlePerfSort('interviews')} 
                    style={{ textAlign: 'center', cursor: 'pointer', transition: 'color 0.2s' }}
                    onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                    onMouseLeave={(e) => e.currentTarget.style.color = ''}
                  >
                    Interviews{renderPerfSortIndicator('interviews')}
                  </th>
                  <th 
                    onClick={() => handlePerfSort('jobsTaken')} 
                    style={{ textAlign: 'center', cursor: 'pointer', transition: 'color 0.2s' }}
                    onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                    onMouseLeave={(e) => e.currentTarget.style.color = ''}
                  >
                    New Jobs Taken{renderPerfSortIndicator('jobsTaken')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredStaffList
                  .map(s => ({
                    staff: s,
                    kpi: mockKpiData[s.id] || { totalCalls: 0, totalTalkTime: 0, callsOver5Min: 0, cvsSent: 0, interviews: 0, jobsTaken: 0 }
                  }))
                  .sort((a, b) => {
                    let valA = 0;
                    let valB = 0;
                    if (perfSortField === 'recruiter') {
                      valA = a.staff.fullName;
                      valB = b.staff.fullName;
                    } else if (perfSortField === 'division') {
                      valA = a.staff.department || '';
                      valB = b.staff.department || '';
                    } else {
                      valA = a.kpi[perfSortField] || 0;
                      valB = b.kpi[perfSortField] || 0;
                    }

                    if (valA < valB) return perfSortDirection === 'asc' ? -1 : 1;
                    if (valA > valB) return perfSortDirection === 'asc' ? 1 : -1;
                    return 0;
                  })
                  .map(({ staff: s, kpi }) => {
                    const targets = s.kpiTargets || {};
                    return (
                      <tr key={s.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                        <td style={{ padding: '12px 10px', fontWeight: 600 }}>👤 {s.fullName}</td>
                        <td>
                          <span style={{ padding: '2px 6px', borderRadius: '4px', backgroundColor: 'rgba(59, 130, 246, 0.1)', color: 'var(--primary)', fontSize: '11px', fontWeight: 600 }}>
                            {s.department}
                          </span>
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          {renderMetricWithTarget(kpi.totalCalls, targets.calls, targetMultiplier, false, s.id, 'all', s.fullName)}
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          {renderMetricWithTarget(kpi.totalTalkTime, targets.talkTimeMin, targetMultiplier, true, s.id, 'connected', s.fullName)}
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          {renderClickableCountPerf(kpi.callsOver5Min, s.id, s.fullName, 'over5m', kpi.callsOver5Min > 5 ? 'var(--success)' : 'var(--text-secondary)')}
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          {renderMetricWithTarget(kpi.cvsSent, targets.cvsSent, targetMultiplier, false)}
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          {renderMetricWithTarget(kpi.interviews, targets.interviews, targetMultiplier, false)}
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          {renderMetricWithTarget(kpi.jobsTaken, targets.jobsTaken, targetMultiplier, false)}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>

        {/* 5. RECRUITER COMPARISON BENCH */}
        <div className="card" style={{ padding: '20px', borderRadius: '8px', border: '1px solid var(--border-color)', marginTop: '20px' }}>
          <div style={{ marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Users size={18} color="var(--primary)" />
            <h4 style={{ margin: 0, fontSize: '14px', fontWeight: 700 }}>👥 Recruiter Comparison Bench</h4>
            <span style={{ fontSize: '11px', color: 'var(--text-muted)', marginLeft: '6px' }}>Compare up to 3 recruiters side-by-side</span>
          </div>

          {/* Selection Dropdowns Row */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px', marginBottom: '20px', borderBottom: '1px solid var(--border-color)', paddingBottom: '16px' }}>
            <div className="form-group">
              <label style={{ fontSize: '11px', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px', fontWeight: 600 }}>Recruiter A:</label>
              <select
                value={compareRecruiterA}
                onChange={(e) => setCompareRecruiterA(e.target.value)}
                className="select-filter"
                style={{ width: '100%', padding: '6px 10px', backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', color: 'var(--text-primary)' }}
              >
                <option value="">-- Choose Recruiter A --</option>
                {filteredStaffList.map(s => (
                  <option key={s.id} value={s.id} disabled={s.id === compareRecruiterB || s.id === compareRecruiterC}>{s.fullName}</option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label style={{ fontSize: '11px', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px', fontWeight: 600 }}>Recruiter B:</label>
              <select
                value={compareRecruiterB}
                onChange={(e) => setCompareRecruiterB(e.target.value)}
                className="select-filter"
                style={{ width: '100%', padding: '6px 10px', backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', color: 'var(--text-primary)' }}
              >
                <option value="">-- Choose Recruiter B --</option>
                {filteredStaffList.map(s => (
                  <option key={s.id} value={s.id} disabled={s.id === compareRecruiterA || s.id === compareRecruiterC}>{s.fullName}</option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label style={{ fontSize: '11px', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px', fontWeight: 600 }}>Recruiter C:</label>
              <select
                value={compareRecruiterC}
                onChange={(e) => setCompareRecruiterC(e.target.value)}
                className="select-filter"
                style={{ width: '100%', padding: '6px 10px', backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', color: 'var(--text-primary)' }}
              >
                <option value="">-- Choose Recruiter C --</option>
                {filteredStaffList.map(s => (
                  <option key={s.id} value={s.id} disabled={s.id === compareRecruiterA || s.id === compareRecruiterB}>{s.fullName}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Side-by-side comparison tables/cards */}
          {(!compareRecruiterA && !compareRecruiterB && !compareRecruiterC) ? (
            <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '12px', border: '1px dashed var(--border-color)', borderRadius: '6px' }}>
              💡 Select one or more recruiters above to compare their call activities and CRM results.
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
              {[
                { key: 'A', id: compareRecruiterA, label: 'Recruiter A' },
                { key: 'B', id: compareRecruiterB, label: 'Recruiter B' },
                { key: 'C', id: compareRecruiterC, label: 'Recruiter C' }
              ].map(col => {
                if (!col.id) {
                  return (
                    <div key={col.key} style={{ padding: '20px', border: '1px dashed var(--border-color)', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: '11px', minHeight: '200px' }}>
                      Slot Empty
                    </div>
                  );
                }

                const sMember = staff.find(s => s.id === col.id);
                const kpi = mockKpiData[col.id] || { totalCalls: 0, totalTalkTime: 0, callsOver5Min: 0, cvsSent: 0, interviews: 0, jobsTaken: 0 };
                const targets = sMember?.kpiTargets || {};

                // Calculate rates/splits
                const avgTalkTime = kpi.totalCalls ? Math.round(kpi.totalTalkTime / kpi.totalCalls) : 0;
                const outRatio = kpi.totalCalls ? Math.round((kpi.outbound / kpi.totalCalls) * 100) : 0;

                return (
                  <div key={col.key} style={{ padding: '16px', border: '1px solid var(--border-color)', borderRadius: '8px', backgroundColor: 'var(--bg-secondary)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <div style={{ borderBottom: '1px solid var(--border-color)', paddingBottom: '8px' }}>
                      <span style={{ fontSize: '10px', fontWeight: 700, color: 'var(--primary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{col.label}</span>
                      <h5 style={{ margin: '2px 0 0 0', fontSize: '14px', fontWeight: 700, color: 'var(--text-primary)' }}>👤 {sMember?.fullName}</h5>
                      <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>{sMember?.department || 'General'}</span>
                    </div>

                    {/* Stats lines */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '12px' }}>
                      
                      {/* 1. Dialer Calls */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ color: 'var(--text-secondary)' }}>Dialer Calls:</span>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                          <span style={{ fontWeight: 700 }}>{kpi.totalCalls} calls</span>
                          {targets.calls ? (
                            <span style={{ fontSize: '9px', color: 'var(--text-muted)' }}>Target: {targets.calls * targetMultiplier}</span>
                          ) : null}
                        </div>
                      </div>

                      {/* 2. Talk Time */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ color: 'var(--text-secondary)' }}>Talk Time:</span>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                          <span style={{ fontWeight: 700 }}>{formatDuration(kpi.totalTalkTime)}</span>
                          {targets.talkTimeMin ? (
                            <span style={{ fontSize: '9px', color: 'var(--text-muted)' }}>Target: {targets.talkTimeMin * targetMultiplier}m</span>
                          ) : null}
                        </div>
                      </div>

                      {/* 3. Avg Call Duration */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ color: 'var(--text-secondary)' }}>Avg Call Duration:</span>
                        <span style={{ fontWeight: 600 }}>{formatDuration(avgTalkTime)}</span>
                      </div>

                      {/* 4. Outbound Ratio */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ color: 'var(--text-secondary)' }}>Outbound Split:</span>
                        <span style={{ fontWeight: 600 }}>{outRatio}% ({kpi.outbound} / {kpi.totalCalls})</span>
                      </div>

                      {/* 5. Quality Calls */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ color: 'var(--text-secondary)' }}>Quality Calls (&gt;5m):</span>
                        <span style={{ fontWeight: 600 }}>{kpi.callsOver5Min} calls</span>
                      </div>

                      {/* 6. CVs Sent */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px dashed var(--border-color)', paddingTop: '6px', marginTop: '2px' }}>
                        <span style={{ color: 'var(--text-secondary)' }}>CVs Sent:</span>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                          <span style={{ fontWeight: 700 }}>{kpi.cvsSent} CVs</span>
                          {targets.cvsSent ? (
                            <span style={{ fontSize: '9px', color: 'var(--text-muted)' }}>Target: {targets.cvsSent * targetMultiplier}</span>
                          ) : null}
                        </div>
                      </div>

                      {/* 7. Interviews */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ color: 'var(--text-secondary)' }}>Interviews Organized:</span>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                          <span style={{ fontWeight: 700 }}>{kpi.interviews}</span>
                          {targets.interviews ? (
                            <span style={{ fontSize: '9px', color: 'var(--text-muted)' }}>Target: {targets.interviews * targetMultiplier}</span>
                          ) : null}
                        </div>
                      </div>

                      {/* 8. Jobs Taken */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ color: 'var(--text-secondary)' }}>Jobs Taken Over:</span>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                          <span style={{ fontWeight: 700 }}>{kpi.jobsTaken}</span>
                          {targets.jobsTaken ? (
                            <span style={{ fontSize: '9px', color: 'var(--text-muted)' }}>Target: {targets.jobsTaken * targetMultiplier}</span>
                          ) : null}
                        </div>
                      </div>

                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </>
    )}</>
      )) : activeSubTab === 'calls' ? (
        <>
          {/* 1. HEADER */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', borderBottom: '1px solid var(--border-color)', paddingBottom: '6px', marginBottom: '8px' }}>
            <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: 'var(--text-primary)' }}>Dialpad Call Logs & Recordings</h3>
            {hasRealCalls ? (
              <span style={{ fontSize: '10px', backgroundColor: 'rgba(16, 185, 129, 0.1)', color: 'var(--success)', padding: '2px 8px', borderRadius: '4px', fontWeight: 700 }}>
                🟢 LIVE WEBHOOK DATA
              </span>
            ) : (
              <span style={{ fontSize: '10px', backgroundColor: 'rgba(245, 158, 11, 0.1)', color: 'var(--warning)', padding: '2px 8px', borderRadius: '4px', fontWeight: 700 }}>
                💡 DEMO MODE (WAITING FOR WEBHOOK EVENT)
              </span>
            )}
          </div>

          {/* 2. COMPACT FILTERS ROW */}
          <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '8px',
            backgroundColor: 'var(--bg-secondary)',
            padding: '8px 12px',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            marginBottom: '10px'
          }}>
            {/* Left: Date Presets */}
            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: '10px', fontWeight: 600, color: 'var(--text-secondary)' }}>Range:</span>
              <div style={{ display: 'flex', gap: '2px', backgroundColor: 'var(--bg-card)', padding: '2px', borderRadius: '4px', border: '1px solid var(--border-color)' }}>
                {[
                  { id: 'today', label: 'Today' },
                  { id: 'yesterday', label: 'Yesterday' },
                  { id: 'this_week', label: 'This Week' },
                  { id: 'this_month', label: 'This Month' },
                  { id: 'custom', label: 'Custom' }
                ].map(btn => (
                  <button
                    key={btn.id}
                    onClick={() => {
                      setCallsTimeRange(btn.id);
                      setCallLogsPage(1);
                    }}
                    className="btn-secondary"
                    style={{
                      padding: '3px 8px',
                      fontSize: '10px',
                      border: 'none',
                      backgroundColor: callsTimeRange === btn.id ? 'var(--primary)' : 'transparent',
                      color: callsTimeRange === btn.id ? 'white' : 'var(--text-secondary)',
                      fontWeight: 600,
                      borderRadius: '3px'
                    }}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>

              {callsTimeRange === 'custom' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', backgroundColor: 'var(--bg-card)', padding: '2px 6px', borderRadius: '4px', border: '1px solid var(--border-color)' }}>
                  <input
                    type="date"
                    value={callsCustomStartDate}
                    onChange={(e) => {
                      setCallsCustomStartDate(e.target.value);
                      setCallLogsPage(1);
                    }}
                    className="form-input"
                    style={{ fontSize: '10px', height: '22px', padding: '1px 3px', width: '100px' }}
                  />
                  <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>to</span>
                  <input
                    type="date"
                    value={callsCustomEndDate}
                    onChange={(e) => {
                      setCallsCustomEndDate(e.target.value);
                      setCallLogsPage(1);
                    }}
                    className="form-input"
                    style={{ fontSize: '10px', height: '22px', padding: '1px 3px', width: '100px' }}
                  />
                </div>
              )}
            </div>

            {/* Right: Search & Direction */}
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              {/* Call Direction */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ fontSize: '10px', color: 'var(--text-secondary)', fontWeight: 600 }}>Dir:</span>
                <select
                  value={callLogsDirection}
                  onChange={(e) => {
                    setCallLogsDirection(e.target.value);
                    setCallLogsPage(1);
                  }}
                  className="select-filter"
                  style={{ padding: '3px 6px', fontSize: '11px', borderRadius: '4px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', color: 'var(--text-primary)', height: '24px' }}
                >
                  <option value="all">All Directions</option>
                  <option value="inbound">Inbound</option>
                  <option value="outbound">Outbound</option>
                </select>
              </div>

              {/* Search text input */}
              <div style={{ position: 'relative', width: '180px' }}>
                <Search size={12} style={{ position: 'absolute', left: '8px', top: '6px', color: 'var(--text-muted)' }} />
                <input
                  type="text"
                  placeholder="Search caller/number..."
                  value={callLogsSearch}
                  onChange={(e) => {
                    setCallLogsSearch(e.target.value);
                    setCallLogsPage(1);
                  }}
                  className="form-input"
                  style={{ paddingLeft: '26px', fontSize: '11px', height: '24px', width: '100%' }}
                />
              </div>
            </div>
          </div>

          {/* 3. TABLE CARD */}
          <div className="card" style={{ padding: '20px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
            {callsLastRefreshed && !isLoadingCalls && (
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', textAlign: 'right', marginBottom: '8px' }}>
                Last refreshed at {callsLastRefreshed}
              </div>
            )}
            {isLoadingCalls ? (
              <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '200px', flexDirection: 'column', gap: '12px' }}>
                <div style={{
                  width: '30px',
                  height: '30px',
                  borderRadius: '50%',
                  border: '3px solid var(--border-color)',
                  borderTopColor: 'var(--primary)',
                  animation: 'spin 1s linear infinite'
                }}></div>
                <span style={{ fontSize: '12px', color: 'var(--text-secondary)', fontWeight: 600 }}>Querying call history...</span>
              </div>
            ) : (
              <>
                {callLogsSubFilter !== 'all' && (
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    backgroundColor: 'rgba(59, 130, 246, 0.08)',
                    border: '1px dashed var(--primary)',
                    borderRadius: '6px',
                    padding: '10px 16px',
                    marginBottom: '16px',
                    fontSize: '12px',
                    color: 'var(--primary)',
                    fontWeight: 600
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '14px' }}>🔍</span>
                      <span>
                        Filtering logs by: <strong style={{ textTransform: 'capitalize', color: 'var(--text-primary)' }}>
                          {callLogsSubFilter === 'over5m' ? '5Min+ Calls' : 
                           callLogsSubFilter === 'over10m' ? '10Min+ Calls' : 
                           callLogsSubFilter + ' Calls'}
                        </strong>
                      </span>
                    </div>
                    <button 
                      onClick={() => setCallLogsSubFilter('all')}
                      className="btn-secondary"
                      style={{
                        padding: '4px 10px',
                        fontSize: '11px',
                        backgroundColor: 'var(--primary)',
                        color: 'white',
                        border: 'none',
                        borderRadius: '4px',
                        fontWeight: 600,
                        cursor: 'pointer'
                      }}
                    >
                      Clear Filter
                    </button>
                  </div>
                )}
                <div style={{ overflowX: 'auto' }}>
                  <table className="table" style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ textAlign: 'left', borderBottom: '2px solid var(--border-color)' }}>
                        <th 
                          onClick={() => handleSort('date')}
                          style={{ padding: '10px 10px', cursor: 'pointer', userSelect: 'none', transition: 'color 0.2s' }}
                          onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                          onMouseLeave={(e) => e.currentTarget.style.color = ''}
                          title="Sort by Time & Date"
                        >
                          Time & Date{renderSortIndicator('date')}
                        </th>
                        <th 
                          onClick={() => handleSort('staffName')}
                          style={{ padding: '10px 0', cursor: 'pointer', userSelect: 'none', transition: 'color 0.2s' }}
                          onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                          onMouseLeave={(e) => e.currentTarget.style.color = ''}
                          title="Sort by Recruiter"
                        >
                          Recruiter{renderSortIndicator('staffName')}
                        </th>
                        <th 
                          onClick={() => handleSort('direction')}
                          style={{ padding: '10px 0', cursor: 'pointer', userSelect: 'none', transition: 'color 0.2s' }}
                          onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                          onMouseLeave={(e) => e.currentTarget.style.color = ''}
                          title="Sort by Direction"
                        >
                          Direction{renderSortIndicator('direction')}
                        </th>
                        <th 
                          onClick={() => handleSort('targetName')}
                          style={{ padding: '10px 0', cursor: 'pointer', userSelect: 'none', transition: 'color 0.2s' }}
                          onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                          onMouseLeave={(e) => e.currentTarget.style.color = ''}
                          title="Sort by Party Name / Number"
                        >
                          Party Name / Number{renderSortIndicator('targetName')}
                        </th>
                        <th 
                          onClick={() => handleSort('targetType')}
                          style={{ padding: '10px 0', cursor: 'pointer', userSelect: 'none', transition: 'color 0.2s' }}
                          onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                          onMouseLeave={(e) => e.currentTarget.style.color = ''}
                          title="Sort by Party Type"
                        >
                          Party Type{renderSortIndicator('targetType')}
                        </th>
                        <th 
                          onClick={() => handleSort('duration')}
                          style={{ padding: '10px 0', textAlign: 'center', cursor: 'pointer', userSelect: 'none', transition: 'color 0.2s' }}
                          onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                          onMouseLeave={(e) => e.currentTarget.style.color = ''}
                          title="Sort by Duration"
                        >
                          Duration{renderSortIndicator('duration')}
                        </th>
                        <th 
                          onClick={() => handleSort('disposition')}
                          style={{ padding: '10px 0', textAlign: 'center', cursor: 'pointer', userSelect: 'none', transition: 'color 0.2s' }}
                          onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                          onMouseLeave={(e) => e.currentTarget.style.color = ''}
                          title="Sort by Disposition"
                        >
                          Disposition{renderSortIndicator('disposition')}
                        </th>
                        <th style={{ padding: '10px 0', textAlign: 'center' }}>Benchmark</th>
                        <th style={{ padding: '10px 0', textAlign: 'center' }}>Recording</th>
                        <th style={{ padding: '10px 0', textAlign: 'center' }}>Transcript</th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayCallsChunk.length > 0 ? (
                        displayCallsChunk.map(call => (
                          <tr key={call.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                            <td style={{ padding: '12px 10px', fontSize: '12px' }}>
                              <span style={{ display: 'block', fontWeight: 600 }}>📅 {call.date}</span>
                              <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>⏱️ {call.time}</span>
                            </td>
                            <td style={{ fontWeight: 600 }}>👤 {call.staffName}</td>
                            <td>
                              <span style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                padding: '3px 8px',
                                borderRadius: '12px',
                                fontSize: '10px',
                                fontWeight: 700,
                                backgroundColor: call.direction === 'Inbound' ? 'rgba(16, 185, 129, 0.1)' : 'rgba(59, 130, 246, 0.1)',
                                color: call.direction === 'Inbound' ? 'var(--success)' : 'var(--primary)'
                              }}>
                                {call.direction === 'Inbound' ? <PhoneIncoming size={10} /> : <PhoneOutgoing size={10} />}
                                {call.direction}
                              </span>
                            </td>
                            <td style={{ fontSize: '12px', fontWeight: 600 }}>
                              📞 <CRMContactLink 
                                phone={call.externalNumber} 
                                defaultName={call.targetName} 
                                companyId={staffMap.get(call.staffId)?.companyId || currentUser?.companyId}
                                crmId={call.crmId}
                                crmRef={call.crmRef}
                                crmName={call.crmName}
                                crmType={call.crmType}
                                crmCompany={call.crmCompany}
                                classificationSource={call.classificationSource}
                                aiReason={call.aiReason}
                              />
                            </td>
                            <td>
                              <PartyTypeBadge 
                                targetType={call.targetType} 
                                classificationSource={call.classificationSource} 
                                crmId={call.crmId} 
                                crmRef={call.crmRef}
                                aiReason={call.aiReason} 
                                phone={call.externalNumber}
                                companyId={staffMap.get(call.staffId)?.companyId || currentUser?.companyId}
                              />
                            </td>
                            <td style={{ textAlign: 'center', fontWeight: 600, fontSize: '12px' }}>{formatDuration(call.duration)}</td>
                            <td style={{ textAlign: 'center' }}>
                              {renderDispositionBadges(call.disposition, call.connected)}
                              {call.isAlpha && (
                                <div style={{ marginTop: '4px' }}>
                                  <span 
                                    title={call.alphaDetails || 'Commercial Alpha detected by AI'}
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '3px',
                                      padding: '2px 6px',
                                      borderRadius: '4px',
                                      fontSize: '9px',
                                      fontWeight: 700,
                                      backgroundColor: 'rgba(245, 158, 11, 0.15)',
                                      color: '#d97706',
                                      border: '1px solid rgba(245, 158, 11, 0.3)',
                                      cursor: 'help'
                                    }}
                                  >
                                    ⚡ {call.alphaType || 'Alpha'}
                                  </span>
                                </div>
                              )}
                              {call.isCallback && (
                                <div style={{ marginTop: '4px' }}>
                                  <span 
                                    title={call.callbackDetails || 'Agreed callback detected by AI'}
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '3px',
                                      padding: '2px 6px',
                                      borderRadius: '4px',
                                      fontSize: '9px',
                                      fontWeight: 700,
                                      backgroundColor: 'rgba(59, 130, 246, 0.15)',
                                      color: 'var(--primary)',
                                      border: '1px solid rgba(59, 130, 246, 0.3)',
                                      cursor: 'help'
                                    }}
                                  >
                                    📅 {call.callbackTimeframe || 'Callback'}
                                  </span>
                                </div>
                              )}
                            </td>
                            <td style={{ textAlign: 'center' }}>
                              {call.duration >= 600 ? (
                                <span style={{
                                  padding: '3px 8px',
                                  borderRadius: '4px',
                                  fontSize: '10px',
                                  fontWeight: 700,
                                  backgroundColor: 'rgba(139, 92, 246, 0.15)',
                                  color: 'rgb(139, 92, 246)'
                                }}>
                                  ⚡ &gt; 10m
                                </span>
                              ) : call.duration >= 300 ? (
                                <span style={{
                                  padding: '3px 8px',
                                  borderRadius: '4px',
                                  fontSize: '10px',
                                  fontWeight: 700,
                                  backgroundColor: 'rgba(59, 130, 246, 0.15)',
                                  color: 'var(--primary)'
                                }}>
                                  ⚡ &gt; 5m
                                </span>
                              ) : (
                                <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>—</span>
                              )}
                            </td>
                            <td style={{ textAlign: 'center' }}>
                              {call.hasRecording ? (
                                <button 
                                  className="btn-secondary" 
                                  onClick={() => {
                                    setActiveCallDetail(call);
                                    setIsPlaying(true);
                                  }}
                                  style={{ padding: '4px 8px', fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                >
                                  <Volume2 size={12} color="var(--primary)" /> Listen
                                </button>
                              ) : (
                                <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>No Audio</span>
                              )}
                            </td>
                            <td style={{ textAlign: 'center' }}>
                              <button 
                                className="btn-secondary"
                                onClick={() => {
                                  setActiveCallDetail(call);
                                  setIsPlaying(false);
                                }}
                                style={{ padding: '4px 8px', fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                              >
                                <FileText size={12} color="var(--primary)" /> View
                              </button>
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={8} style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
                            No call logs found in the selected date range.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Pagination */}
                <div style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginTop: '16px',
                  paddingTop: '12px',
                  borderTop: '1px solid var(--border-color)',
                  flexWrap: 'wrap',
                  gap: '12px'
                }}>
                  <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                    Showing {filteredAndSearchedCalls.length > 0 ? (callLogsPage - 1) * callLogsPageSize + 1 : 0} to {Math.min(filteredAndSearchedCalls.length, callLogsPage * callLogsPageSize)} of {filteredAndSearchedCalls.length} calls
                  </span>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button
                      onClick={() => setCallLogsPage(p => Math.max(1, p - 1))}
                      disabled={callLogsPage === 1}
                      className="btn-secondary"
                      style={{ padding: '6px 12px', fontSize: '12px', opacity: callLogsPage === 1 ? 0.5 : 1, cursor: callLogsPage === 1 ? 'not-allowed' : 'pointer' }}
                    >
                      ◀ Previous
                    </button>
                    <span style={{ display: 'flex', alignItems: 'center', px: '8px', fontSize: '12px', fontWeight: 600 }}>
                      Page {callLogsPage} of {totalCallLogsPages}
                    </span>
                    <button
                      onClick={() => setCallLogsPage(p => Math.min(totalCallLogsPages, p + 1))}
                      disabled={callLogsPage === totalCallLogsPages}
                      className="btn-secondary"
                      style={{ padding: '6px 12px', fontSize: '12px', opacity: callLogsPage === totalCallLogsPages ? 0.5 : 1, cursor: callLogsPage === totalCallLogsPages ? 'not-allowed' : 'pointer' }}
                    >
                      Next ▶
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </>
      ) : activeSubTab === 'qandle' ? (
        <>
          {/* 1. HEADER */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', borderBottom: '1px solid var(--border-color)', paddingBottom: '6px', marginBottom: '8px' }}>
            <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: 'var(--text-primary)' }}>Qandle Attendance & Productivity Logs</h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {syncQandleSuccess && (
                <span style={{ fontSize: '11px', color: 'var(--success)', fontWeight: 600 }}>
                  ✓ {syncQandleSuccess}
                </span>
              )}
              {syncQandleError && (
                <span style={{ fontSize: '11px', color: 'var(--error)', fontWeight: 600 }}>
                  ⚠ {syncQandleError}
                </span>
              )}
              <button
                onClick={handleSyncQandle}
                disabled={isSyncingQandle}
                className="btn-secondary"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '4px 8px',
                  borderRadius: '4px',
                  fontSize: '10px',
                  fontWeight: 600,
                  opacity: isSyncingQandle ? 0.6 : 1,
                  cursor: isSyncingQandle ? 'not-allowed' : 'pointer'
                }}
              >
                <style>{`
                  @keyframes qandle-spin {
                    from { transform: rotate(0deg); }
                    to { transform: rotate(360deg); }
                  }
                  .qandle-spin-icon {
                    animation: qandle-spin 1s linear infinite;
                  }
                `}</style>
                <RefreshCw 
                  size={12} 
                  className={isSyncingQandle ? 'qandle-spin-icon' : ''} 
                  style={{ transition: 'transform 0.2s' }}
                />
                {isSyncingQandle ? 'Syncing...' : 'Sync Qandle'}
              </button>
              <span style={{ fontSize: '10px', backgroundColor: 'rgba(16, 185, 129, 0.1)', color: 'var(--success)', padding: '2px 8px', borderRadius: '4px', fontWeight: 700 }}>
                ⚡ AUTO-SYNC 5m (7 AM–7 PM) &bull; 🔒 11 PM CLOSE
              </span>
            </div>
          </div>

          {/* 2. COMPACT FILTERS ROW */}
          <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '8px',
            backgroundColor: 'var(--bg-secondary)',
            padding: '8px 12px',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            marginBottom: '10px'
          }}>
            {/* Left: Date Presets */}
            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: '10px', fontWeight: 600, color: 'var(--text-secondary)' }}>Range:</span>
              <div style={{ display: 'flex', gap: '2px', backgroundColor: 'var(--bg-card)', padding: '2px', borderRadius: '4px', border: '1px solid var(--border-color)' }}>
                {[
                  { id: 'today', label: 'Today' },
                  { id: 'yesterday', label: 'Yesterday' },
                  { id: 'this_week', label: 'This Week' },
                  { id: 'this_month', label: 'This Month' },
                  { id: 'custom', label: 'Custom' }
                ].map(btn => (
                  <button
                    key={btn.id}
                    onClick={() => {
                      setQandleTimeRange(btn.id);
                      setQandlePage(1);
                    }}
                    className="btn-secondary"
                    style={{
                      padding: '3px 8px',
                      fontSize: '10px',
                      border: 'none',
                      backgroundColor: qandleTimeRange === btn.id ? 'var(--primary)' : 'transparent',
                      color: qandleTimeRange === btn.id ? 'white' : 'var(--text-secondary)',
                      fontWeight: 600,
                      borderRadius: '3px'
                    }}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>

              {qandleTimeRange === 'custom' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', backgroundColor: 'var(--bg-card)', padding: '2px 6px', borderRadius: '4px', border: '1px solid var(--border-color)' }}>
                  <input
                    type="date"
                    value={qandleCustomStartDate}
                    onChange={(e) => {
                      setQandleCustomStartDate(e.target.value);
                      setQandlePage(1);
                    }}
                    className="form-input"
                    style={{ fontSize: '10px', height: '22px', padding: '1px 3px', width: '100px' }}
                  />
                  <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>to</span>
                  <input
                    type="date"
                    value={qandleCustomEndDate}
                    onChange={(e) => {
                      setQandleCustomEndDate(e.target.value);
                      setQandlePage(1);
                    }}
                    className="form-input"
                    style={{ fontSize: '10px', height: '22px', padding: '1px 3px', width: '100px' }}
                  />
                </div>
              )}
            </div>

            {/* Right: Search */}
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ position: 'relative', width: '220px' }}>
                <Search size={12} style={{ position: 'absolute', left: '8px', top: '6px', color: 'var(--text-muted)' }} />
                <input
                  type="text"
                  placeholder="Search recruiter or code..."
                  value={qandleSearch}
                  onChange={(e) => {
                    setQandleSearch(e.target.value);
                    setQandlePage(1);
                  }}
                  className="form-input"
                  style={{ paddingLeft: '26px', fontSize: '11px', height: '24px', width: '100%' }}
                />
              </div>
            </div>
          </div>

          {/* 3. TABLE CARD */}
          <div className="card" style={{ padding: '20px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
            {qandleLastRefreshed && !isLoadingQandle && (
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', textAlign: 'right', marginBottom: '8px' }}>
                Last refreshed at {qandleLastRefreshed}
              </div>
            )}
            {isLoadingQandle ? (
              <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '200px', flexDirection: 'column', gap: '12px' }}>
                <div style={{
                  width: '30px',
                  height: '30px',
                  borderRadius: '50%',
                  border: '3px solid var(--border-color)',
                  borderTopColor: 'var(--primary)',
                  animation: 'spin 1s linear infinite'
                }}></div>
                <span style={{ fontSize: '12px', color: 'var(--text-secondary)', fontWeight: 600 }}>Querying attendance logs...</span>
              </div>
            ) : filteredAndSearchedQandle.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--text-secondary)' }}>
                <Clock size={40} style={{ color: 'var(--text-muted)', marginBottom: '12px' }} />
                <h4 style={{ margin: '0 0 6px 0', fontWeight: 700 }}>No Attendance Records Found</h4>
                <p style={{ margin: 0, fontSize: '12px' }}>
                  There are no Qandle logs matching the selected search query, date range, or filters.
                </p>
              </div>
            ) : (
              <>
                <div style={{ overflowX: 'auto' }}>
                  <table className="table" style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ textAlign: 'left', borderBottom: '2px solid var(--border-color)' }}>
                        <th 
                          onClick={() => handleQandleSort('date')}
                          style={{ padding: '10px 10px', cursor: 'pointer', userSelect: 'none', transition: 'color 0.2s' }}
                          onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                          onMouseLeave={(e) => e.currentTarget.style.color = ''}
                        >
                          Date{renderQandleSortIndicator('date')}
                        </th>
                        <th 
                          onClick={() => handleQandleSort('staffName')}
                          style={{ padding: '10px 10px', cursor: 'pointer', userSelect: 'none', transition: 'color 0.2s' }}
                          onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                          onMouseLeave={(e) => e.currentTarget.style.color = ''}
                        >
                          Recruiter{renderQandleSortIndicator('staffName')}
                        </th>
                        <th 
                          onClick={() => handleQandleSort('department')}
                          style={{ padding: '10px 10px', cursor: 'pointer', userSelect: 'none', transition: 'color 0.2s' }}
                          onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                          onMouseLeave={(e) => e.currentTarget.style.color = ''}
                        >
                          Division{renderQandleSortIndicator('department')}
                        </th>
                        <th 
                          onClick={() => handleQandleSort('arrivalTime')}
                          style={{ padding: '10px 10px', cursor: 'pointer', userSelect: 'none', transition: 'color 0.2s', textAlign: 'center' }}
                          onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                          onMouseLeave={(e) => e.currentTarget.style.color = ''}
                        >
                          🚪 Log In / Arrival{renderQandleSortIndicator('arrivalTime')}
                        </th>
                        <th 
                          onClick={() => handleQandleSort('leftTime')}
                          style={{ padding: '10px 10px', cursor: 'pointer', userSelect: 'none', transition: 'color 0.2s', textAlign: 'center' }}
                          onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                          onMouseLeave={(e) => e.currentTarget.style.color = ''}
                        >
                          🚪 Log Out / Left{renderQandleSortIndicator('leftTime')}
                        </th>
                        <th 
                          style={{ padding: '10px 10px', userSelect: 'none', textAlign: 'center' }}
                        >
                          Status
                        </th>
                        <th 
                          onClick={() => handleQandleSort('productiveTimeSeconds')}
                          style={{ padding: '10px 10px', cursor: 'pointer', userSelect: 'none', transition: 'color 0.2s', textAlign: 'center' }}
                          onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                          onMouseLeave={(e) => e.currentTarget.style.color = ''}
                        >
                          ⚡ Productive Hours{renderQandleSortIndicator('productiveTimeSeconds')}
                        </th>
                        <th 
                          onClick={() => handleQandleSort('deskTimeSeconds')}
                          style={{ padding: '10px 10px', cursor: 'pointer', userSelect: 'none', transition: 'color 0.2s', textAlign: 'center' }}
                          onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                          onMouseLeave={(e) => e.currentTarget.style.color = ''}
                        >
                          💻 Active Desk Time{renderQandleSortIndicator('deskTimeSeconds')}
                        </th>
                        <th 
                          onClick={() => handleQandleSort('timeAtWorkSeconds')}
                          style={{ padding: '10px 10px', cursor: 'pointer', userSelect: 'none', transition: 'color 0.2s', textAlign: 'center' }}
                          onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                          onMouseLeave={(e) => e.currentTarget.style.color = ''}
                        >
                          🏢 Time at Work{renderQandleSortIndicator('timeAtWorkSeconds')}
                        </th>
                        <th 
                          onClick={() => handleQandleSort('effectiveness')}
                          style={{ padding: '10px 10px', cursor: 'pointer', userSelect: 'none', transition: 'color 0.2s', textAlign: 'center' }}
                          onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                          onMouseLeave={(e) => e.currentTarget.style.color = ''}
                        >
                          🎯 Effectiveness{renderQandleSortIndicator('effectiveness')}
                        </th>
                        <th 
                          onClick={() => handleQandleSort('productivity')}
                          style={{ padding: '10px 10px', cursor: 'pointer', userSelect: 'none', transition: 'color 0.2s', textAlign: 'center' }}
                          onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
                          onMouseLeave={(e) => e.currentTarget.style.color = ''}
                        >
                          📈 Productivity{renderQandleSortIndicator('productivity')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayQandleChunk.map((row) => {
                        const dateObj = new Date(row.date);
                        const formattedDateStr = isNaN(dateObj.getTime()) 
                          ? row.date 
                          : dateObj.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

                        return (
                          <tr key={row.id} style={{ borderBottom: '1px solid var(--border-color)', height: '48px' }}>
                            <td style={{ padding: '10px', fontWeight: 600, fontSize: '12px', whiteSpace: 'nowrap' }}>
                              📅 {formattedDateStr}
                            </td>
                            <td style={{ padding: '10px', fontWeight: 600, fontSize: '13px' }}>
                              👤 {row.staffName}
                              <span style={{ display: 'block', fontSize: '10px', color: 'var(--text-muted)' }}>
                                {row.employeeCode}
                              </span>
                            </td>
                            <td style={{ padding: '10px' }}>
                              <span style={{
                                padding: '2px 6px',
                                borderRadius: '4px',
                                backgroundColor: 'rgba(59, 130, 246, 0.1)',
                                color: 'var(--primary)',
                                fontSize: '11px',
                                fontWeight: 600
                              }}>
                                {row.department}
                              </span>
                            </td>
                            <td style={{ padding: '10px', textAlign: 'center', fontWeight: 600, fontSize: '12px' }}>
                              {row.arrivalTime || '-'}
                            </td>
                            <td style={{ padding: '10px', textAlign: 'center', fontWeight: 600, fontSize: '12px' }}>
                              {row.leftTime || '-'}
                            </td>
                            <td style={{ padding: '10px', textAlign: 'center' }}>
                              {row.isClosed || (row.leftTime && row.leftTime !== '-') ? (
                                <span style={{ padding: '2px 7px', borderRadius: '4px', backgroundColor: 'rgba(100, 116, 139, 0.12)', color: 'var(--text-secondary)', fontSize: '10.5px', fontWeight: 700 }}>
                                  🔒 Closed
                                </span>
                              ) : row.arrivalTime && row.arrivalTime !== '-' ? (
                                <span style={{ padding: '2px 7px', borderRadius: '4px', backgroundColor: 'rgba(34, 197, 94, 0.12)', color: 'var(--success)', fontSize: '10.5px', fontWeight: 700 }}>
                                  🟢 Active
                                </span>
                              ) : (
                                <span style={{ padding: '2px 7px', borderRadius: '4px', backgroundColor: 'var(--bg-secondary)', color: 'var(--text-muted)', fontSize: '10.5px' }}>
                                  ⚪ Absent
                                </span>
                              )}
                            </td>
                            <td style={{ padding: '10px', textAlign: 'center', fontWeight: 600, fontSize: '12px', color: 'var(--primary)' }}>
                              {formatDuration(row.productiveTimeSeconds)}
                            </td>
                            <td style={{ padding: '10px', textAlign: 'center', fontWeight: 500, fontSize: '12px' }}>
                              {formatDuration(row.deskTimeSeconds)}
                            </td>
                            <td style={{ padding: '10px', textAlign: 'center', fontWeight: 500, fontSize: '12px', color: 'var(--text-secondary)' }}>
                              {formatDuration(row.timeAtWorkSeconds)}
                            </td>
                            <td style={{ padding: '10px', textAlign: 'center' }}>
                              {renderPercentageBadge(row.effectiveness)}
                            </td>
                            <td style={{ padding: '10px', textAlign: 'center' }}>
                              {renderPercentageBadge(row.productivity)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* PAGINATION PANEL */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '16px', flexWrap: 'wrap', gap: '12px' }}>
                  <span style={{ fontSize: '12px', color: 'var(--text-secondary)', fontWeight: 600 }}>
                    Showing records {Math.min(filteredAndSearchedQandle.length, (qandlePage - 1) * qandlePageSize + 1)} to {Math.min(filteredAndSearchedQandle.length, qandlePage * qandlePageSize)} of {filteredAndSearchedQandle.length}
                  </span>
                  
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button
                      onClick={() => setQandlePage(p => Math.max(1, p - 1))}
                      disabled={qandlePage === 1}
                      className="btn-secondary"
                      style={{ padding: '6px 12px', fontSize: '12px', opacity: qandlePage === 1 ? 0.5 : 1, cursor: qandlePage === 1 ? 'not-allowed' : 'pointer' }}
                    >
                      ◀ Previous
                    </button>
                    <span style={{ display: 'flex', alignItems: 'center', px: '8px', fontSize: '12px', fontWeight: 600 }}>
                      Page {qandlePage} of {totalQandlePages}
                    </span>
                    <button
                      onClick={() => setQandlePage(p => Math.min(totalQandlePages, p + 1))}
                      disabled={qandlePage === totalQandlePages}
                      className="btn-secondary"
                      style={{ padding: '6px 12px', fontSize: '12px', opacity: qandlePage === totalQandlePages ? 0.5 : 1, cursor: qandlePage === totalQandlePages ? 'not-allowed' : 'pointer' }}
                    >
                      Next ▶
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </>
      ) : activeSubTab === 'crm_activities' ? (
        <>
          {/* 1. HEADER */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', borderBottom: '1px solid var(--border-color)', paddingBottom: '6px', marginBottom: '8px' }}>
            <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: 'var(--text-primary)' }}>Recruitly CRM Activity Logs</h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '10px', backgroundColor: 'rgba(59, 130, 246, 0.1)', color: 'var(--primary)', padding: '2px 8px', borderRadius: '4px', fontWeight: 700 }}>
                📡 LIVE ZAPIER Webhook Pipeline
              </span>
            </div>
          </div>

          {/* 2. SECONDARY TABS & FILTERS */}
          <div style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
            backgroundColor: 'var(--bg-secondary)',
            padding: '8px 12px',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            marginBottom: '10px'
          }}>
            {/* Row 1: Range preset + Search */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
              {/* Left: Date presets */}
              <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ fontSize: '10px', fontWeight: 600, color: 'var(--text-secondary)' }}>Range:</span>
                <div style={{ display: 'flex', gap: '2px', backgroundColor: 'var(--bg-card)', padding: '2px', borderRadius: '4px', border: '1px solid var(--border-color)' }}>
                  {[
                    { id: 'today', label: 'Today' },
                    { id: 'yesterday', label: 'Yesterday' },
                    { id: 'this_week', label: 'This Week' },
                    { id: 'this_month', label: 'This Month' },
                    { id: 'custom', label: 'Custom' }
                  ].map(btn => (
                    <button
                      key={btn.id}
                      onClick={() => {
                        setCrmTimeRange(btn.id);
                        setCrmPage(1);
                      }}
                      style={{
                        padding: '3px 8px',
                        fontSize: '10px',
                        fontWeight: 600,
                        border: 'none',
                        cursor: 'pointer',
                        borderRadius: '3px',
                        backgroundColor: crmTimeRange === btn.id ? 'var(--primary)' : 'transparent',
                        color: crmTimeRange === btn.id ? 'white' : 'var(--text-secondary)',
                        transition: 'all 0.15s ease'
                      }}
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>

                {crmTimeRange === 'custom' && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', backgroundColor: 'var(--bg-card)', padding: '2px 6px', borderRadius: '4px', border: '1px solid var(--border-color)' }}>
                    <input
                      type="date"
                      value={crmCustomStartDate}
                      onChange={(e) => {
                        setCrmCustomStartDate(e.target.value);
                        setCrmPage(1);
                      }}
                      className="form-input"
                      style={{ fontSize: '10px', height: '22px', padding: '1px 3px', width: '100px' }}
                    />
                    <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>to</span>
                    <input
                      type="date"
                      value={crmCustomEndDate}
                      onChange={(e) => {
                        setCrmCustomEndDate(e.target.value);
                        setCrmPage(1);
                      }}
                      className="form-input"
                      style={{ fontSize: '10px', height: '22px', padding: '1px 3px', width: '100px' }}
                    />
                  </div>
                )}
              </div>

              {/* Right: Search */}
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <div style={{ position: 'relative', width: '220px' }}>
                  <Search size={12} style={{ position: 'absolute', left: '8px', top: '6px', color: 'var(--text-muted)' }} />
                  <input
                    type="text"
                    value={crmSearch}
                    onChange={(e) => {
                      setCrmSearch(e.target.value);
                      setCrmPage(1);
                    }}
                    placeholder="Search candidate, job, recruiter..."
                    className="form-input"
                    style={{ paddingLeft: '26px', fontSize: '11px', height: '24px', width: '100%' }}
                  />
                </div>
              </div>
            </div>

            {/* Row 2: Filter Pills & Counts */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', borderTop: '1px solid var(--border-color)', paddingTop: '6px' }}>
              <div style={{ display: 'flex', gap: '4px', overflowX: 'auto', paddingBottom: '2px', flex: 1 }}>
                {[
                  { id: 'all', label: 'All' },
                  { id: 'cv_sent', label: '📄 CV Shared' },
                  { id: 'speculative_cv', label: '📨 Speculative' },
                  { id: 'interview', label: '🤝 Interview' },
                  { id: 'opportunity', label: '📈 Opps' },
                  { id: 'job_taken', label: '📋 Jobs' },
                  { id: 'placement', label: '🏆 Placements' }
                ].map(tab => (
                  <button
                    key={tab.id}
                    onClick={() => {
                      setCrmActivityFilter(tab.id);
                      setCrmPage(1);
                    }}
                    style={{
                      padding: '3px 10px',
                      borderRadius: '12px',
                      fontSize: '10px',
                      fontWeight: 600,
                      border: '1px solid var(--border-color)',
                      cursor: 'pointer',
                      backgroundColor: crmActivityFilter === tab.id ? 'var(--primary)' : 'var(--bg-card)',
                      color: crmActivityFilter === tab.id ? '#fff' : 'var(--text-secondary)',
                      transition: 'all 0.15s ease',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '11px' }}>
                <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>
                  Found {filteredAndSearchedCrm.length} activities
                </span>
                {crmLastRefreshed && !isLoadingCrm && (
                  <span style={{ color: 'var(--text-muted)' }}>
                    • Refreshed {crmLastRefreshed}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* 3. RECORDS TABLE */}
          <div className="card" style={{ padding: '0', borderRadius: '8px', border: '1px solid var(--border-color)', overflow: 'hidden' }}>
            {isLoadingCrm ? (
              <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '300px', flexDirection: 'column', gap: '12px' }}>
                <div style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: '50%',
                  border: '3px solid var(--border-color)',
                  borderTopColor: 'var(--primary)',
                  animation: 'spin 1s linear infinite'
                }}></div>
                <span style={{ fontSize: '13px', color: 'var(--text-secondary)', fontWeight: 600 }}>Loading CRM logs...</span>
              </div>
            ) : filteredAndSearchedCrm.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-muted)' }}>
                No Recruitly CRM activities found matching the current selections.
              </div>
            ) : (
              <>
                <div style={{ overflowX: 'auto' }}>
                  <table className="table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                    <thead>
                      <tr style={{ backgroundColor: 'var(--bg-secondary)', borderBottom: '2px solid var(--border-color)', textAlign: 'left' }}>
                        <th 
                          onClick={() => {
                            setCrmSortField('timestamp');
                            setCrmSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
                          }}
                          style={{ padding: '12px 16px', color: 'var(--text-secondary)', cursor: 'pointer', whiteSpace: 'nowrap' }}
                        >
                          Time & Date {crmSortField === 'timestamp' && (crmSortDirection === 'asc' ? '▲' : '▼')}
                        </th>
                        <th 
                          onClick={() => {
                            setCrmSortField('recruiterName');
                            setCrmSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
                          }}
                          style={{ padding: '12px 16px', color: 'var(--text-secondary)', cursor: 'pointer', whiteSpace: 'nowrap' }}
                        >
                          Recruiter {crmSortField === 'recruiterName' && (crmSortDirection === 'asc' ? '▲' : '▼')}
                        </th>
                        <th 
                          onClick={() => {
                            setCrmSortField('activityType');
                            setCrmSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
                          }}
                          style={{ padding: '12px 16px', color: 'var(--text-secondary)', cursor: 'pointer', whiteSpace: 'nowrap' }}
                        >
                          Activity Type {crmSortField === 'activityType' && (crmSortDirection === 'asc' ? '▲' : '▼')}
                        </th>
                        <th 
                          onClick={() => {
                            setCrmSortField('candidateName');
                            setCrmSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
                          }}
                          style={{ padding: '12px 16px', color: 'var(--text-secondary)', cursor: 'pointer', whiteSpace: 'nowrap' }}
                        >
                          Candidate {crmSortField === 'candidateName' && (crmSortDirection === 'asc' ? '▲' : '▼')}
                        </th>
                        <th 
                          onClick={() => {
                            setCrmSortField('clientCompany');
                            setCrmSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
                          }}
                          style={{ padding: '12px 16px', color: 'var(--text-secondary)', cursor: 'pointer', whiteSpace: 'nowrap' }}
                        >
                          Client Company {crmSortField === 'clientCompany' && (crmSortDirection === 'asc' ? '▲' : '▼')}
                        </th>
                        <th 
                          onClick={() => {
                            setCrmSortField('contactName');
                            setCrmSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
                          }}
                          style={{ padding: '12px 16px', color: 'var(--text-secondary)', cursor: 'pointer', whiteSpace: 'nowrap' }}
                        >
                          Client Contact {crmSortField === 'contactName' && (crmSortDirection === 'asc' ? '▲' : '▼')}
                        </th>
                        <th 
                          onClick={() => {
                            setCrmSortField('jobTitle');
                            setCrmSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
                          }}
                          style={{ padding: '12px 16px', color: 'var(--text-secondary)', cursor: 'pointer', whiteSpace: 'nowrap' }}
                        >
                          Job Vacancy {crmSortField === 'jobTitle' && (crmSortDirection === 'asc' ? '▲' : '▼')}
                        </th>
                        <th 
                          onClick={() => {
                            setCrmSortField('placementValue');
                            setCrmSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
                          }}
                          style={{ padding: '12px 16px', color: 'var(--text-secondary)', cursor: 'pointer', whiteSpace: 'nowrap', textAlign: 'right' }}
                        >
                          Value {crmSortField === 'placementValue' && (crmSortDirection === 'asc' ? '▲' : '▼')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayCrmChunk.map(doc => {
                        const dateFormatted = doc.timestamp 
                          ? new Date(doc.timestamp).toLocaleString('en-GB', {
                              timeZone: 'Europe/London',
                              day: '2-digit',
                              month: 'short',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit'
                            })
                          : doc.dateKey;

                        const getCrmTypeBadge = (type) => {
                          let label = type;
                          let bg = 'rgba(107, 114, 128, 0.1)';
                          let color = 'var(--text-secondary)';

                          if (type === 'cv_sent') {
                            label = '📄 CV Shared for Job';
                            bg = 'rgba(59, 130, 246, 0.1)';
                            color = 'var(--primary)';
                          } else if (type === 'speculative_cv') {
                            label = '📨 Speculative CV';
                            bg = 'rgba(139, 92, 246, 0.1)';
                            color = '#8b5cf6';
                          } else if (type === 'interview') {
                            label = '🤝 Interview';
                            bg = 'rgba(245, 158, 11, 0.1)';
                            color = '#f59e0b';
                          } else if (type === 'opportunity') {
                            label = '💼 Job Created';
                            bg = 'rgba(16, 185, 129, 0.1)';
                            color = 'var(--success)';
                          } else if (type === 'placement') {
                            label = '🏆 Placement';
                            bg = 'rgba(236, 72, 153, 0.1)';
                            color = '#ec4899';
                          }

                          return (
                            <span style={{
                              padding: '2px 8px',
                              borderRadius: '20px',
                              fontSize: '11px',
                              fontWeight: 600,
                              backgroundColor: bg,
                              color: color,
                              border: `1px solid ${color}33`,
                              display: 'inline-block'
                            }}>
                              {label}
                            </span>
                          );
                        };

                        return (
                          <tr key={doc.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                            <td style={{ padding: '12px 16px', whiteSpace: 'nowrap', fontWeight: 500 }}>
                              {dateFormatted}
                            </td>
                            <td style={{ padding: '12px 16px', fontWeight: 600 }}>
                              {doc.recruiterName}
                            </td>
                            <td style={{ padding: '12px 16px' }}>
                              {getCrmTypeBadge(doc.activityType)}
                            </td>
                            <td style={{ padding: '12px 16px', fontWeight: 500 }}>
                              {doc.candidateName || '-'}
                            </td>
                            <td style={{ padding: '12px 16px' }}>
                              {doc.clientCompany ? (
                                <CRMContactLink 
                                  phone="" 
                                  defaultName={doc.clientCompany} 
                                  companyId={staffMap.get(doc.recruiterId)?.companyId || currentUser?.companyId}
                                />
                              ) : '-'}
                            </td>
                            <td style={{ padding: '12px 16px' }}>
                              {doc.contactName ? (
                                <div>
                                  <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{doc.contactName}</div>
                                  {doc.contactJobTitle && (
                                    <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>{doc.contactJobTitle}</div>
                                  )}
                                </div>
                              ) : '-'}
                            </td>
                            <td style={{ padding: '12px 16px', color: 'var(--text-secondary)' }}>
                              {doc.jobTitle || '-'}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 700, color: 'var(--success)' }}>
                              {doc.activityType === 'placement' && doc.placementValue 
                                ? `£${Number(doc.placementValue).toLocaleString()}` 
                                : '-'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Pagination footer */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 16px', backgroundColor: 'var(--bg-secondary)', borderTop: '1px solid var(--border-color)', flexWrap: 'wrap', gap: '12px' }}>
                  <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                    Showing page <strong>{crmPage}</strong> of <strong>{totalCrmPages}</strong>
                  </span>
                  
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button
                      onClick={() => setCrmPage(p => Math.max(1, p - 1))}
                      disabled={crmPage === 1}
                      className="btn-secondary"
                      style={{ padding: '6px 12px', fontSize: '12px', opacity: crmPage === 1 ? 0.5 : 1, cursor: crmPage === 1 ? 'not-allowed' : 'pointer' }}
                    >
                      ◀ Previous
                    </button>
                    <span style={{ display: 'flex', alignItems: 'center', fontSize: '12px', fontWeight: 600, padding: '0 8px' }}>
                      {crmPage} / {totalCrmPages}
                    </span>
                    <button
                      onClick={() => setCrmPage(p => Math.min(totalCrmPages, p + 1))}
                      disabled={crmPage === totalCrmPages}
                      className="btn-secondary"
                      style={{ padding: '6px 12px', fontSize: '12px', opacity: crmPage === totalCrmPages ? 0.5 : 1, cursor: crmPage === totalCrmPages ? 'not-allowed' : 'pointer' }}
                    >
                      Next ▶
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </>
      ) : activeSubTab === 'mapping' ? (
        /* Recruiter Dialpad Mapping View */
        <div className="card" style={{ padding: '20px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
          <div style={{ marginBottom: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
            <div>
              <h4 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: 'var(--text-primary)' }}>Recruiter Platform Integration Mapping</h4>
              <p style={{ margin: '4px 0 0 0', fontSize: '12px', color: 'var(--text-secondary)' }}>
                Configure matching user credentials for Qandle (Attendance), Dialpad (Calls), and Recruitly (CRM) for each recruiter.
              </p>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              {/* Provider Counts Badge */}
              <div style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '4px 10px',
                borderRadius: '6px',
                backgroundColor: 'rgba(59, 130, 246, 0.08)',
                border: '1px solid rgba(59, 130, 246, 0.2)',
                fontSize: '11px',
                fontWeight: 600,
                color: 'var(--text-secondary)'
              }}>
                <span>⏰ Qandle: <strong style={{ color: 'var(--primary)' }}>{providerUsers.qandle.length}</strong></span>
                <span style={{ color: 'var(--border-color)' }}>|</span>
                <span>📞 Dialpad: <strong style={{ color: 'var(--primary)' }}>{providerUsers.dialpad.length}</strong></span>
                <span style={{ color: 'var(--border-color)' }}>|</span>
                <span>💼 Recruitly: <strong style={{ color: 'var(--primary)' }}>{providerUsers.recruitly.length}</strong></span>
              </div>

              {/* Sync Provider Users Button */}
              <button
                onClick={() => fetchProviderUsers(true)}
                disabled={loadingProviders}
                className="btn-secondary"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '6px 12px',
                  fontSize: '11px',
                  fontWeight: 600,
                  cursor: loadingProviders ? 'not-allowed' : 'pointer'
                }}
                title="Force refresh user lists directly from Qandle, Dialpad, and Recruitly"
              >
                <RefreshCw size={12} className={loadingProviders ? 'animate-spin' : ''} />
                <span>{loadingProviders ? 'Syncing...' : 'Sync Providers'}</span>
              </button>

              {/* Auto-Suggest & Map Button */}
              <button
                onClick={handleAutoMapAllUnmapped}
                className="btn-secondary"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '6px 12px',
                  fontSize: '11px',
                  fontWeight: 600,
                  backgroundColor: 'rgba(16, 185, 129, 0.1)',
                  color: 'var(--success)',
                  border: '1px solid rgba(16, 185, 129, 0.3)',
                  cursor: 'pointer'
                }}
                title="Auto-match unmapped recruiters by full name against Qandle, Dialpad, and Recruitly rosters"
              >
                <Sparkles size={12} />
                <span>Auto-Suggest Unmapped</span>
              </button>

              {/* Bulk set shifts button */}
              {selectedMappingStaffIds.length > 0 && (
                <button
                  onClick={() => {
                    setIsBulkEditingMapping(true);
                    setBulkTimezone('Europe/London');
                    setBulkWorkHoursStart('08:00');
                    setBulkWorkHoursEnd('18:00');
                  }}
                  className="btn-secondary"
                  style={{
                    padding: '6px 14px',
                    backgroundColor: 'var(--primary)',
                    color: '#fff',
                    border: 'none',
                    borderRadius: '6px',
                    fontSize: '11px',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  🕒 Bulk Set Shift ({selectedMappingStaffIds.length})
                </button>
              )}
            </div>
          </div>

          <div style={{ position: 'relative', marginBottom: '16px', maxWidth: '380px' }}>
            <Search size={14} style={{ position: 'absolute', left: '10px', top: '10px', color: 'var(--text-muted)' }} />
            <input
              type="text"
              placeholder="Search recruiters by name..."
              value={mappingSearch}
              onChange={(e) => setMappingSearch(e.target.value)}
              className="form-input"
              style={{ paddingLeft: '32px', fontSize: '12px', height: '34px' }}
            />
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table className="table" style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '2px solid var(--border-color)' }}>
                  <th style={{ padding: '10px 0', width: '40px', textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      checked={
                        staff.filter(s => s.status !== 'exited').filter(s => {
                          if (mappingSearch) {
                            return s.fullName.toLowerCase().includes(mappingSearch.toLowerCase());
                          }
                          return true;
                        }).length > 0 &&
                        staff.filter(s => s.status !== 'exited').filter(s => {
                          if (mappingSearch) {
                            return s.fullName.toLowerCase().includes(mappingSearch.toLowerCase());
                          }
                          return true;
                        }).every(s => selectedMappingStaffIds.includes(s.id))
                      }
                      onChange={(e) => {
                        const list = staff.filter(s => s.status !== 'exited').filter(s => {
                          if (mappingSearch) {
                            return s.fullName.toLowerCase().includes(mappingSearch.toLowerCase());
                          }
                          return true;
                        });
                        if (e.target.checked) {
                          setSelectedMappingStaffIds(list.map(s => s.id));
                        } else {
                          setSelectedMappingStaffIds([]);
                        }
                      }}
                      style={{ cursor: 'pointer', width: '15px', height: '15px' }}
                    />
                  </th>
                  <th style={{ padding: '10px', minWidth: '150px' }}>Recruiter</th>
                  <th style={{ minWidth: '180px' }}>⏰ Qandle Mapping</th>
                  <th style={{ minWidth: '220px' }}>📞 Dialpad Mapping</th>
                  <th style={{ minWidth: '180px' }}>💼 Recruitly Mapping</th>
                  <th style={{ minWidth: '180px' }}>🕒 Shift & Timezone</th>
                  <th style={{ textAlign: 'center', minWidth: '100px' }}>KPI Tracking</th>
                  <th style={{ textAlign: 'center', minWidth: '120px' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {staff
                  .filter(s => s.status !== 'exited')
                  .filter(s => {
                    if (mappingSearch) {
                      return s.fullName.toLowerCase().includes(mappingSearch.toLowerCase());
                    }
                    return true;
                  })
                  .map(s => {
                    const aliases = (s.additionalEmails || '').split(',').map(e => e.trim()).filter(Boolean);
                    const isEditing = editingStaffId === s.id;
                    const suggestedQandle = findSuggestedProviderUser(s, providerUsers.qandle);
                    const suggestedDialpad = findSuggestedProviderUser(s, providerUsers.dialpad);
                    const suggestedRecruitly = findSuggestedProviderUser(s, providerUsers.recruitly);

                    return (
                      <tr key={s.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                        <td style={{ padding: '10px 0', textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            checked={selectedMappingStaffIds.includes(s.id)}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedMappingStaffIds(prev => [...prev, s.id]);
                              } else {
                                setSelectedMappingStaffIds(prev => prev.filter(id => id !== s.id));
                              }
                            }}
                            style={{ cursor: 'pointer', width: '15px', height: '15px' }}
                          />
                        </td>
                        <td style={{ padding: '12px 10px' }}>
                          <span style={{ fontWeight: 600, display: 'block' }}>👤 {s.fullName}</span>
                          <span style={{ fontSize: '10px', color: 'var(--text-muted)', display: 'block' }}>{s.department || 'No department'}</span>
                          <span style={{ fontSize: '11px', color: 'var(--primary)', display: 'block', marginTop: '2px' }}>
                            ✉️ {s.businessEmail || s.personalEmail || s.email || 'No email registered'}
                          </span>
                          <span style={{ fontSize: '10px', color: 'var(--text-muted)', fontFamily: 'monospace', display: 'block' }}>
                            ID: {s.employeeId ? `${s.employeeId} (${s.id})` : s.id}
                          </span>
                        </td>
                        <td>
                          {isEditing ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                              <select
                                className="form-input"
                                value={
                                  providerUsers.qandle.some(u => u.email === (editingQandleEmail || '').toLowerCase())
                                    ? (editingQandleEmail || '').toLowerCase()
                                    : (editingQandleEmail ? '__custom__' : '')
                                }
                                onChange={(e) => {
                                  const val = e.target.value;
                                  if (val === '__custom__') {
                                    setCustomInputToggles(prev => ({ ...prev, [s.id]: { ...(prev[s.id] || {}), qandle: true } }));
                                  } else {
                                    setEditingQandleEmail(val);
                                  }
                                }}
                                style={{ width: '100%', fontSize: '11px', height: '30px', padding: '2px 6px' }}
                              >
                                <option value="">-- Select Qandle Account --</option>
                                {suggestedQandle && (
                                  <optgroup label="✨ Suggested Match">
                                    <option value={suggestedQandle.email}>
                                      ⭐ {suggestedQandle.name} {suggestedQandle.code ? `[${suggestedQandle.code}]` : ''} - {suggestedQandle.email}
                                    </option>
                                  </optgroup>
                                )}
                                {providerUsers.qandle.length > 0 && (
                                  <optgroup label={`All Qandle Employees (${providerUsers.qandle.length})`}>
                                    {providerUsers.qandle.map(u => (
                                      <option key={u.id || u.email} value={u.email}>
                                        {u.name} {u.code ? `[${u.code}]` : ''} - {u.email}
                                      </option>
                                    ))}
                                  </optgroup>
                                )}
                                <option value="__custom__">✏️ Custom / Manual Entry...</option>
                              </select>
                              {(customInputToggles[s.id]?.qandle || (editingQandleEmail && !providerUsers.qandle.some(u => u.email === (editingQandleEmail || '').toLowerCase())) || providerUsers.qandle.length === 0) && (
                                <input
                                  type="text"
                                  className="form-input"
                                  value={editingQandleEmail}
                                  onChange={(e) => setEditingQandleEmail(e.target.value)}
                                  placeholder="qandle.email@humres.co.uk"
                                  style={{ width: '100%', fontSize: '11px', height: '26px' }}
                                />
                              )}
                            </div>
                          ) : (
                            <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                              {s.qandleEmail ? (
                                <span style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{s.qandleEmail}</span>
                              ) : (s.businessEmail || s.personalEmail) ? (
                                <span>{s.businessEmail || s.personalEmail}</span>
                              ) : (
                                <span style={{ color: 'var(--warning)', fontStyle: 'italic' }}>Not Mapped</span>
                              )}
                            </span>
                          )}
                        </td>
                        <td>
                          {isEditing ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                              <select
                                className="form-input"
                                value={
                                  providerUsers.dialpad.some(u => u.email === (editingDialpadEmail || '').toLowerCase())
                                    ? (editingDialpadEmail || '').toLowerCase()
                                    : (editingDialpadEmail ? '__custom__' : '')
                                }
                                onChange={(e) => {
                                  const val = e.target.value;
                                  if (val === '__custom__') {
                                    setCustomInputToggles(prev => ({ ...prev, [s.id]: { ...(prev[s.id] || {}), dialpad: true } }));
                                  } else {
                                    setEditingDialpadEmail(val);
                                  }
                                }}
                                style={{ width: '100%', fontSize: '11px', height: '30px', padding: '2px 6px' }}
                              >
                                <option value="">-- Select Dialpad Account --</option>
                                {suggestedDialpad && (
                                  <optgroup label="✨ Suggested Match">
                                    <option value={suggestedDialpad.email}>
                                      ⭐ {suggestedDialpad.name} - {suggestedDialpad.email}
                                    </option>
                                  </optgroup>
                                )}
                                {providerUsers.dialpad.length > 0 && (
                                  <optgroup label={`All Dialpad Accounts (${providerUsers.dialpad.length})`}>
                                    {providerUsers.dialpad.map(u => (
                                      <option key={u.id || u.email} value={u.email}>
                                        {u.name} - {u.email}
                                      </option>
                                    ))}
                                  </optgroup>
                                )}
                                <option value="__custom__">✏️ Custom / Manual Entry...</option>
                              </select>
                              {(customInputToggles[s.id]?.dialpad || (editingDialpadEmail && !providerUsers.dialpad.some(u => u.email === (editingDialpadEmail || '').toLowerCase())) || providerUsers.dialpad.length === 0) && (
                                <input
                                  type="text"
                                  className="form-input"
                                  value={editingDialpadEmail}
                                  onChange={(e) => setEditingDialpadEmail(e.target.value)}
                                  placeholder="dialpad.email@humres.co.uk"
                                  style={{ width: '100%', fontSize: '11px', height: '26px' }}
                                />
                              )}
                              <input
                                type="text"
                                className="form-input"
                                value={editingAliases}
                                onChange={(e) => setEditingAliases(e.target.value)}
                                placeholder="Aliases (comma-separated)"
                                style={{ width: '100%', fontSize: '11px', height: '26px' }}
                              />
                            </div>
                          ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                              <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                                {s.dialpadEmail ? (
                                  <span style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{s.dialpadEmail}</span>
                                ) : (s.businessEmail || s.personalEmail) ? (
                                  <span>{s.businessEmail || s.personalEmail}</span>
                                ) : (
                                  <span style={{ color: 'var(--warning)', fontStyle: 'italic' }}>Not Mapped</span>
                                )}
                              </span>
                              {aliases.length > 0 && (
                                <div style={{ display: 'flex', gap: '2px', flexWrap: 'wrap' }}>
                                  {aliases.map((alias, idx) => (
                                    <span key={idx} style={{
                                      padding: '1px 4px',
                                      borderRadius: '8px',
                                      backgroundColor: 'rgba(59, 130, 246, 0.1)',
                                      color: 'var(--primary)',
                                      fontSize: '9px',
                                      fontWeight: 600
                                    }}>
                                      {alias}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                        <td>
                          {isEditing ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                              <select
                                className="form-input"
                                value={
                                  providerUsers.recruitly.some(u => u.email === (editingRecruitlyEmail || '').toLowerCase())
                                    ? (editingRecruitlyEmail || '').toLowerCase()
                                    : (editingRecruitlyEmail ? '__custom__' : '')
                                }
                                onChange={(e) => {
                                  const val = e.target.value;
                                  if (val === '__custom__') {
                                    setCustomInputToggles(prev => ({ ...prev, [s.id]: { ...(prev[s.id] || {}), recruitly: true } }));
                                  } else {
                                    setEditingRecruitlyEmail(val);
                                  }
                                }}
                                style={{ width: '100%', fontSize: '11px', height: '30px', padding: '2px 6px' }}
                              >
                                <option value="">-- Select Recruitly Account --</option>
                                {suggestedRecruitly && (
                                  <optgroup label="✨ Suggested Match">
                                    <option value={suggestedRecruitly.email}>
                                      ⭐ {suggestedRecruitly.name} - {suggestedRecruitly.email} {suggestedRecruitly.role ? `[${suggestedRecruitly.role}]` : ''}
                                    </option>
                                  </optgroup>
                                )}
                                {providerUsers.recruitly.length > 0 && (
                                  <optgroup label={`All Recruitly Users (${providerUsers.recruitly.length})`}>
                                    {providerUsers.recruitly.map(u => (
                                      <option key={u.id || u.email} value={u.email}>
                                        {u.name} - {u.email} {u.role ? `[${u.role}]` : ''}
                                      </option>
                                    ))}
                                  </optgroup>
                                )}
                                <option value="__custom__">✏️ Custom / Manual Entry...</option>
                              </select>
                              {(customInputToggles[s.id]?.recruitly || (editingRecruitlyEmail && !providerUsers.recruitly.some(u => u.email === (editingRecruitlyEmail || '').toLowerCase())) || providerUsers.recruitly.length === 0) && (
                                <input
                                  type="text"
                                  className="form-input"
                                  value={editingRecruitlyEmail}
                                  onChange={(e) => setEditingRecruitlyEmail(e.target.value)}
                                  placeholder="recruitly.email@humres.co.uk"
                                  style={{ width: '100%', fontSize: '11px', height: '26px' }}
                                />
                              )}
                            </div>
                          ) : (
                            <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                              {s.recruitlyEmail ? (
                                <span style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{s.recruitlyEmail}</span>
                              ) : (s.businessEmail || s.personalEmail) ? (
                                <span>{s.businessEmail || s.personalEmail}</span>
                              ) : (
                                <span style={{ color: 'var(--warning)', fontStyle: 'italic' }}>Not Mapped</span>
                              )}
                            </span>
                          )}
                        </td>
                        <td>
                          {isEditing ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                              <select
                                className="form-input"
                                value={editingTimezone}
                                onChange={(e) => setEditingTimezone(e.target.value)}
                                style={{ width: '100%', fontSize: '12px', height: '32px', padding: '4px' }}
                              >
                                <option value="Europe/London">Europe/London (UK)</option>
                                <option value="Asia/Kolkata">Asia/Kolkata (India)</option>
                                <option value="Africa/Johannesburg">Africa/Johannesburg (SA)</option>
                                <option value="UTC">UTC</option>
                              </select>
                              <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                                <input
                                  type="time"
                                  className="form-input"
                                  value={editingWorkHoursStart}
                                  onChange={(e) => setEditingWorkHoursStart(e.target.value)}
                                  style={{ width: '50%', fontSize: '11px', height: '28px', padding: '2px' }}
                                />
                                <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>to</span>
                                <input
                                  type="time"
                                  className="form-input"
                                  value={editingWorkHoursEnd}
                                  onChange={(e) => setEditingWorkHoursEnd(e.target.value)}
                                  style={{ width: '50%', fontSize: '11px', height: '28px', padding: '2px' }}
                                />
                              </div>
                            </div>
                          ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                              <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)' }}>
                                🕒 {s.workHoursStart || '08:00'} - {s.workHoursEnd || '18:00'}
                              </span>
                              <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                                🌍 {s.timezone || (String(s.employeeCode || s.employee_code || '').startsWith('THIND') || String(s.employeeCode || s.employee_code || '').startsWith('HRIND') ? 'Asia/Kolkata' : 'Europe/London')}
                              </span>
                            </div>
                          )}
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            checked={isStaffDialpadTracked(s)}
                            onChange={async (e) => {
                              try {
                                const updated = {
                                  ...s,
                                  dialpadTracked: e.target.checked
                                };
                                await useBoundStore.getState().updateStaff(updated);
                                onShowToast?.(`Updated KPI tracking status for ${s.fullName}`, 'success');
                              } catch (err) {
                                console.error("Error updating tracking status:", err);
                                onShowToast?.('Failed to update tracking status', 'error');
                              }
                            }}
                            style={{ 
                              width: '16px', 
                              height: '16px', 
                              cursor: 'pointer',
                              accentColor: 'var(--primary)'
                            }}
                            title={`Toggle KPI Tracking for ${s.fullName}`}
                          />
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          {isEditing ? (
                            <div style={{ display: 'flex', gap: '4px', justifyContent: 'center' }}>
                              <button
                                onClick={() => handleSaveAliases(s.id)}
                                className="btn-secondary"
                                style={{ padding: '4px 8px', fontSize: '11px', backgroundColor: 'var(--success)', color: '#fff', border: 'none' }}
                              >
                                Save
                              </button>
                              <button
                                onClick={() => setEditingStaffId(null)}
                                className="btn-secondary"
                                style={{ padding: '4px 8px', fontSize: '11px' }}
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => {
                                setEditingStaffId(s.id);
                                setEditingAliases(s.additionalEmails || '');
                                setEditingQandleEmail(s.qandleEmail || suggestedQandle?.email || '');
                                setEditingDialpadEmail(s.dialpadEmail || suggestedDialpad?.email || '');
                                setEditingRecruitlyEmail(s.recruitlyEmail || suggestedRecruitly?.email || '');
                                setEditingTimezone(s.timezone || (String(s.employeeCode || s.employee_code || '').startsWith('THIND') || String(s.employeeCode || s.employee_code || '').startsWith('HRIND') ? 'Asia/Kolkata' : 'Europe/London'));
                                setEditingWorkHoursStart(s.workHoursStart || '08:00');
                                setEditingWorkHoursEnd(s.workHoursEnd || '18:00');
                              }}
                              className="btn-secondary"
                              style={{ padding: '4px 8px', fontSize: '11px' }}
                            >
                              ⚙️ Edit Mapping
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      ) : activeSubTab === 'webhook_logs' ? (
        <WebhookLogsTab onShowToast={onShowToast} />
      ) : activeSubTab === 'import_data' ? (
        <CRMImporterTab onShowToast={onShowToast} staff={staff} companies={companies} />
      ) : (
        /* KPI Targets Settings View */
        <div className="card" style={{ padding: '20px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
          <div style={{ marginBottom: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
            <div>
              <h4 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: 'var(--text-primary)' }}>Recruiter KPI Targets Settings</h4>
              <p style={{ margin: '4px 0 0 0', fontSize: '12px', color: 'var(--text-secondary)' }}>
                Set custom benchmark targets for tracked recruiters. Performance scorecards and leaderboards will compare real-time progress against these values.
              </p>
            </div>
            
            {/* Bulk set button */}
            {selectedStaffIds.length > 0 && (
              <button
                onClick={() => {
                  setEditingTargetsStaffId('bulk');
                  setTargetCalls(40);
                  setTargetTalkTimeMin(60);
                  setTargetCvsSent(5);
                  setTargetSpeculativeCvs(2);
                  setTargetJobsTaken(1);
                  setTargetInterviews(2);
                  setTargetPlacements(4);
                  setTargetPlacementValue(15000);
                }}
                className="btn-secondary"
                style={{
                  padding: '8px 16px',
                  backgroundColor: 'var(--primary)',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '6px',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  boxShadow: '0 2px 4px rgba(0,0,0,0.1)'
                }}
              >
                🎯 Bulk Set Targets ({selectedStaffIds.length})
              </button>
            )}
          </div>

          <div style={{ position: 'relative', marginBottom: '16px', maxWidth: '380px' }}>
            <Search size={14} style={{ position: 'absolute', left: '10px', top: '10px', color: 'var(--text-muted)' }} />
            <input
              type="text"
              placeholder="Search tracked recruiters..."
              value={mappingSearch}
              onChange={(e) => setMappingSearch(e.target.value)}
              className="form-input"
              style={{ paddingLeft: '32px', fontSize: '12px', height: '34px' }}
            />
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table className="table" style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '2px solid var(--border-color)' }}>
                  <th style={{ padding: '10px 0', width: '40px', textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      checked={
                        staff.filter(isStaffDialpadTracked).filter(s => {
                          if (mappingSearch) {
                            return s.fullName.toLowerCase().includes(mappingSearch.toLowerCase());
                          }
                          return true;
                        }).length > 0 &&
                        staff.filter(isStaffDialpadTracked).filter(s => {
                          if (mappingSearch) {
                            return s.fullName.toLowerCase().includes(mappingSearch.toLowerCase());
                          }
                          return true;
                        }).every(s => selectedStaffIds.includes(s.id))
                      }
                      onChange={(e) => {
                        const list = staff.filter(isStaffDialpadTracked).filter(s => {
                          if (mappingSearch) {
                            return s.fullName.toLowerCase().includes(mappingSearch.toLowerCase());
                          }
                          return true;
                        });
                        if (e.target.checked) {
                          setSelectedStaffIds(list.map(s => s.id));
                        } else {
                          setSelectedStaffIds([]);
                        }
                      }}
                      style={{ cursor: 'pointer', width: '15px', height: '15px' }}
                    />
                  </th>
                  <th style={{ padding: '10px' }}>Recruiter</th>
                  <th>Department</th>
                  <th style={{ textAlign: 'center' }}>Daily Phone Targets</th>
                  <th style={{ textAlign: 'center' }}>Daily CRM Targets</th>
                  <th style={{ textAlign: 'center' }}>Monthly Targets</th>
                  <th style={{ textAlign: 'center' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {staff
                  .filter(isStaffDialpadTracked)
                  .filter(s => {
                    if (mappingSearch) {
                      return s.fullName.toLowerCase().includes(mappingSearch.toLowerCase());
                    }
                    return true;
                  })
                  .map(s => {
                    const targets = s.kpiTargets || {};
                    return (
                      <tr key={s.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                        <td style={{ textAlign: 'center', padding: '10px 0' }}>
                          <input
                            type="checkbox"
                            checked={selectedStaffIds.includes(s.id)}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedStaffIds(prev => [...prev, s.id]);
                              } else {
                                setSelectedStaffIds(prev => prev.filter(id => id !== s.id));
                              }
                            }}
                            style={{ cursor: 'pointer', width: '15px', height: '15px' }}
                          />
                        </td>
                        <td style={{ padding: '12px 10px', fontWeight: 600 }}>👤 {s.fullName}</td>
                        <td>
                          <span style={{ padding: '2px 6px', borderRadius: '4px', backgroundColor: 'rgba(59, 130, 246, 0.1)', color: 'var(--primary)', fontSize: '11px', fontWeight: 600 }}>
                            {s.department || 'General'}
                          </span>
                        </td>
                        <td style={{ textAlign: 'center', fontSize: '12px', color: 'var(--text-secondary)' }}>
                          📞 {targets.calls || 40} calls / ⏱️ {targets.talkTimeMin || 60} mins
                        </td>
                        <td style={{ textAlign: 'center', fontSize: '12px', color: 'var(--text-secondary)' }}>
                          📄 {targets.cvsSent || 5} CVs / 💼 {targets.interviews || 2} Int
                        </td>
                        <td style={{ textAlign: 'center', fontSize: '12px', color: 'var(--text-secondary)' }}>
                          🏆 {targets.placements || 4} Placements / £{Number(targets.placementValue || 15000).toLocaleString()}
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <button
                            onClick={() => handleOpenTargetsEditor(s)}
                            className="btn-secondary"
                            style={{ padding: '6px 12px', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                          >
                            🎯 Set Targets
                          </button>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* KPI TARGETS EDITOR MODAL */}
      {editingTargetsStaffId && (() => {
        const targetStaff = staff.find(s => s.id === editingTargetsStaffId);
        return (
          <div style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: '20px',
            backdropFilter: 'blur(3px)'
          }}>
            <div style={{
              backgroundColor: 'var(--bg-primary)',
              borderRadius: '12px',
              width: '100%',
              maxWidth: '560px',
              border: '1px solid var(--border-color)',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.3)',
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column'
            }}>
              {/* Modal Header */}
              <div style={{
                padding: '16px 20px',
                borderBottom: '1px solid var(--border-color)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                backgroundColor: 'var(--bg-secondary)'
              }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: 'var(--text-primary)' }}>
                    🎯 Configure KPI Benchmarks
                  </h3>
                  <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                    Setting target benchmarks for **{editingTargetsStaffId === 'bulk' ? `${selectedStaffIds.length} Selected Recruiters` : targetStaff?.fullName}**
                  </span>
                </div>
                <button
                  onClick={() => setEditingTargetsStaffId(null)}
                  style={{
                    border: 'none',
                    background: 'none',
                    fontSize: '18px',
                    cursor: 'pointer',
                    color: 'var(--text-muted)'
                  }}
                >
                  ✕
                </button>
              </div>

              {/* Modal Body */}
              <div style={{ padding: '20px', maxHeight: '420px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
                
                {/* 1. Daily Phone Targets */}
                <div>
                  <h5 style={{ margin: '0 0 10px 0', fontSize: '12px', color: 'var(--primary)', fontWeight: 700, borderBottom: '1px solid var(--border-color)', paddingBottom: '4px' }}>
                    📞 Daily Phone System Benchmarks
                  </h5>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div className="form-group">
                      <label style={{ fontSize: '11px', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Daily Call Target:</label>
                      <input
                        type="number"
                        className="form-input"
                        value={targetCalls}
                        onChange={(e) => setTargetCalls(Number(e.target.value))}
                        style={{ width: '100%', fontSize: '12px', height: '34px' }}
                      />
                    </div>
                    <div className="form-group">
                      <label style={{ fontSize: '11px', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Daily Talk Time (mins) Target:</label>
                      <input
                        type="number"
                        className="form-input"
                        value={targetTalkTimeMin}
                        onChange={(e) => setTargetTalkTimeMin(Number(e.target.value))}
                        style={{ width: '100%', fontSize: '12px', height: '34px' }}
                      />
                    </div>
                  </div>
                </div>

                {/* 2. Daily CRM Targets */}
                <div>
                  <h5 style={{ margin: '0 0 10px 0', fontSize: '12px', color: 'var(--primary)', fontWeight: 700, borderBottom: '1px solid var(--border-color)', paddingBottom: '4px' }}>
                    📄 Daily CRM Action Benchmarks
                  </h5>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div className="form-group">
                      <label style={{ fontSize: '11px', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Daily CVs Sent Target:</label>
                      <input
                        type="number"
                        className="form-input"
                        value={targetCvsSent}
                        onChange={(e) => setTargetCvsSent(Number(e.target.value))}
                        style={{ width: '100%', fontSize: '12px', height: '34px' }}
                      />
                    </div>
                    <div className="form-group">
                      <label style={{ fontSize: '11px', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Daily Speculative CVs Target:</label>
                      <input
                        type="number"
                        className="form-input"
                        value={targetSpeculativeCvs}
                        onChange={(e) => setTargetSpeculativeCvs(Number(e.target.value))}
                        style={{ width: '100%', fontSize: '12px', height: '34px' }}
                      />
                    </div>
                  </div>
                  
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginTop: '10px' }}>
                    <div className="form-group">
                      <label style={{ fontSize: '11px', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Daily Jobs Taken Target:</label>
                      <input
                        type="number"
                        className="form-input"
                        value={targetJobsTaken}
                        onChange={(e) => setTargetJobsTaken(Number(e.target.value))}
                        style={{ width: '100%', fontSize: '12px', height: '34px' }}
                      />
                    </div>
                    <div className="form-group">
                      <label style={{ fontSize: '11px', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Daily Interviews Target:</label>
                      <input
                        type="number"
                        className="form-input"
                        value={targetInterviews}
                        onChange={(e) => setTargetInterviews(Number(e.target.value))}
                        style={{ width: '100%', fontSize: '12px', height: '34px' }}
                      />
                    </div>
                  </div>
                </div>

                {/* 3. Monthly Targets */}
                <div>
                  <h5 style={{ margin: '0 0 10px 0', fontSize: '12px', color: 'var(--primary)', fontWeight: 700, borderBottom: '1px solid var(--border-color)', paddingBottom: '4px' }}>
                    🏆 Monthly Financial Benchmarks
                  </h5>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div className="form-group">
                      <label style={{ fontSize: '11px', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Monthly Placements Count:</label>
                      <input
                        type="number"
                        className="form-input"
                        value={targetPlacements}
                        onChange={(e) => setTargetPlacements(Number(e.target.value))}
                        style={{ width: '100%', fontSize: '12px', height: '34px' }}
                      />
                    </div>
                    <div className="form-group">
                      <label style={{ fontSize: '11px', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Monthly Placement Value (£):</label>
                      <input
                        type="number"
                        className="form-input"
                        value={targetPlacementValue}
                        onChange={(e) => setTargetPlacementValue(Number(e.target.value))}
                        style={{ width: '100%', fontSize: '12px', height: '34px' }}
                      />
                    </div>
                  </div>
                </div>

              </div>

              {/* Modal Footer */}
              <div style={{
                padding: '12px 20px',
                borderTop: '1px solid var(--border-color)',
                display: 'flex',
                justifyContent: 'flex-end',
                gap: '8px',
                backgroundColor: 'var(--bg-secondary)'
              }}>
                <button
                  onClick={() => setEditingTargetsStaffId(null)}
                  className="btn-secondary"
                  style={{ padding: '6px 14px', fontSize: '12px' }}
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveTargets}
                  className="btn-secondary"
                  style={{ padding: '6px 14px', fontSize: '12px', backgroundColor: 'var(--primary)', color: '#fff', border: 'none' }}
                >
                  Save Benchmarks
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* BULB SHIFT EDITOR MODAL */}
      {isBulkEditingMapping && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.6)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
          padding: '20px',
          backdropFilter: 'blur(3px)'
        }}>
          <div style={{
            backgroundColor: 'var(--bg-primary)',
            borderRadius: '12px',
            width: '100%',
            maxWidth: '460px',
            border: '1px solid var(--border-color)',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.3)',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column'
          }}>
            {/* Modal Header */}
            <div style={{
              padding: '16px 20px',
              borderBottom: '1px solid var(--border-color)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              backgroundColor: 'var(--bg-secondary)'
            }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: 'var(--text-primary)' }}>
                  🕒 Bulk Configure Work Shifts
                </h3>
                <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                  Setting shift details for **{selectedMappingStaffIds.length} Selected Recruiters**
                </span>
              </div>
              <button
                onClick={() => setIsBulkEditingMapping(false)}
                style={{
                  border: 'none',
                  background: 'none',
                  fontSize: '18px',
                  cursor: 'pointer',
                  color: 'var(--text-muted)'
                }}
              >
                ✕
              </button>
            </div>

            {/* Modal Body */}
            <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div>
                <label className="form-label" style={{ display: 'block', marginBottom: '6px', fontSize: '12px', fontWeight: 600 }}>
                  Timezone
                </label>
                <select
                  value={bulkTimezone}
                  onChange={(e) => setBulkTimezone(e.target.value)}
                  className="form-input"
                  style={{ width: '100%', fontSize: '12px', height: '36px' }}
                >
                  <option value="Europe/London">UK Time (Europe/London)</option>
                  <option value="Asia/Kolkata">India Time (Asia/Kolkata)</option>
                  <option value="Africa/Johannesburg">South Africa Time (Africa/Johannesburg)</option>
                  <option value="UTC">UTC</option>
                </select>
              </div>

              <div style={{ display: 'flex', gap: '12px' }}>
                <div style={{ flex: 1 }}>
                  <label className="form-label" style={{ display: 'block', marginBottom: '6px', fontSize: '12px', fontWeight: 600 }}>
                    Shift Start (Local)
                  </label>
                  <input
                    type="time"
                    className="form-input"
                    value={bulkWorkHoursStart}
                    onChange={(e) => setBulkWorkHoursStart(e.target.value)}
                    style={{ width: '100%', fontSize: '12px', height: '36px' }}
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <label className="form-label" style={{ display: 'block', marginBottom: '6px', fontSize: '12px', fontWeight: 600 }}>
                    Shift End (Local)
                  </label>
                  <input
                    type="time"
                    className="form-input"
                    value={bulkWorkHoursEnd}
                    onChange={(e) => setBulkWorkHoursEnd(e.target.value)}
                    style={{ width: '100%', fontSize: '12px', height: '36px' }}
                  />
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div style={{
              padding: '12px 20px',
              borderTop: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-secondary)',
              display: 'flex',
              justifyContent: 'flex-end',
              gap: '12px'
            }}>
              <button
                onClick={() => setIsBulkEditingMapping(false)}
                className="btn-secondary"
                style={{
                  padding: '8px 16px',
                  fontSize: '12px',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-primary)',
                  color: 'var(--text-primary)'
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleBulkSaveShifts}
                className="btn-primary"
                style={{
                  padding: '8px 16px',
                  fontSize: '12px',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  border: 'none',
                  backgroundColor: 'var(--primary)',
                  color: '#fff',
                  fontWeight: 600
                }}
              >
                Apply to {selectedMappingStaffIds.length} Recruiters
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 6. CALL DETAIL AUDIO PLAYBACK & TRANSCRIPT MODAL */}
      {activeCallDetail && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.6)',
          backdropFilter: 'blur(4px)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 1000
        }}>
          <div className="card" style={{
            width: '100%',
            maxWidth: '600px',
            borderRadius: '8px',
            border: '1px solid var(--border-color)',
            overflow: 'hidden',
            boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
            backgroundColor: 'var(--bg-primary)'
          }}>
            {/* Modal Header */}
            <div style={{
              padding: '16px',
              borderBottom: '1px solid var(--border-color)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center'
            }}>
              <div>
                <h4 style={{ margin: 0, fontSize: '14px', fontWeight: 700 }}>
                  📞 Call Logs Audit: {activeCallDetail.staffName} ↔ <CRMContactLink phone={activeCallDetail.externalNumber} defaultName={activeCallDetail.targetName} companyId={staffMap.get(activeCallDetail.staffId)?.companyId || currentUser?.companyId} crmId={activeCallDetail.crmId} crmRef={activeCallDetail.crmRef} crmName={activeCallDetail.crmName} crmType={activeCallDetail.crmType} crmCompany={activeCallDetail.crmCompany} classificationSource={activeCallDetail.classificationSource} aiReason={activeCallDetail.aiReason} />
                </h4>
                <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  {activeCallDetail.date} @ {activeCallDetail.time} ({formatDuration(activeCallDetail.duration)})
                </span>
              </div>
              <button 
                onClick={() => {
                  setActiveCallDetail(null);
                  setIsPlaying(false);
                }}
                className="btn-secondary"
                style={{ padding: '4px 8px', fontSize: '12px' }}
              >
                ✕ Close
              </button>
            </div>

            {/* Modal Body */}
            <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              
              {/* Audio Playback Controls */}
              {activeCallDetail.hasRecording && (
                <div style={{
                  padding: '12px',
                  borderRadius: '6px',
                  backgroundColor: 'var(--bg-secondary)',
                  border: '1px solid var(--border-color)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px'
                }}>
                  <span style={{ fontSize: '10px', fontWeight: 600, color: 'var(--text-secondary)' }}>🔊 Dialpad Call Recording Playback</span>
                  
                  {activeCallDetail.recordingUrl && activeCallDetail.recordingUrl.startsWith('http') && !activeCallDetail.recordingUrl.includes('dialpad.com/blob/') ? (
                    <audio 
                      src={activeCallDetail.recordingUrl} 
                      controls 
                      autoPlay={isPlaying}
                      style={{ width: '100%', borderRadius: '4px' }} 
                    />
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '8px 0', color: 'var(--text-muted)', fontSize: '11px' }}>
                      <span className="loading-spinner" style={{ display: 'inline-block', width: '12px', height: '12px', border: '2px solid var(--border-color)', borderTopColor: 'var(--primary)', borderRadius: '50%', animation: 'spin 1s linear infinite' }}></span>
                      <span>Generating secure recording playback link...</span>
                    </div>
                  )}
                </div>
              )}

              {/* Party Type & CRM ID Badge */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)' }}>👤 Classification:</span>
                <PartyTypeBadge 
                  targetType={activeCallDetail.targetType} 
                  classificationSource={activeCallDetail.classificationSource} 
                  crmId={activeCallDetail.crmId} 
                  crmRef={activeCallDetail.crmRef}
                  aiReason={activeCallDetail.aiReason} 
                  phone={activeCallDetail.externalNumber}
                  companyId={staffMap.get(activeCallDetail.staffId)?.companyId || currentUser?.companyId}
                />
              </div>

              {/* Disposition Badge */}
              {activeCallDetail.disposition && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)' }}>🏷️ Recruiter Disposition:</span>
                  <span style={{ backgroundColor: 'rgba(79, 70, 229, 0.15)', color: 'var(--primary)', padding: '2px 8px', borderRadius: '12px', fontSize: '10px', fontWeight: 600, border: '1px solid rgba(79, 70, 229, 0.3)' }}>
                    {activeCallDetail.disposition}
                  </span>
                </div>
              )}

              {/* AI Market Alpha Intelligence Card */}
              {activeCallDetail.isAlpha && (
                <div style={{
                  padding: '12px 14px',
                  borderRadius: '8px',
                  backgroundColor: 'rgba(245, 158, 11, 0.08)',
                  border: '1px solid rgba(245, 158, 11, 0.35)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '12px', fontWeight: 700, color: '#d97706', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      ⚡ AI Market Alpha Detected
                    </span>
                    {activeCallDetail.alphaType && (
                      <span style={{
                        backgroundColor: 'rgba(245, 158, 11, 0.2)',
                        color: '#b45309',
                        padding: '2px 8px',
                        borderRadius: '12px',
                        fontSize: '10px',
                        fontWeight: 700,
                        border: '1px solid rgba(245, 158, 11, 0.3)'
                      }}>
                        {activeCallDetail.alphaType}
                      </span>
                    )}
                  </div>
                  {activeCallDetail.alphaDetails && (
                    <p style={{ margin: 0, fontSize: '11px', color: 'var(--text-primary)', lineHeight: '1.5', fontWeight: 500 }}>
                      {activeCallDetail.alphaDetails}
                    </p>
                  )}
                </div>
              )}

              {/* AI Agreed Callback / Follow-Up Card */}
              {activeCallDetail.isCallback && (
                <div style={{
                  padding: '12px 14px',
                  borderRadius: '8px',
                  backgroundColor: 'rgba(59, 130, 246, 0.08)',
                  border: '1px solid rgba(59, 130, 246, 0.35)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      📅 AI Agreed Callback / Follow-Up
                    </span>
                    {activeCallDetail.callbackTimeframe && (
                      <span style={{
                        backgroundColor: 'rgba(59, 130, 246, 0.15)',
                        color: 'var(--primary)',
                        padding: '2px 8px',
                        borderRadius: '12px',
                        fontSize: '10px',
                        fontWeight: 700,
                        border: '1px solid rgba(59, 130, 246, 0.3)'
                      }}>
                        ⏱️ {activeCallDetail.callbackTimeframe}
                      </span>
                    )}
                  </div>
                  {activeCallDetail.callbackDetails && (
                    <p style={{ margin: 0, fontSize: '11px', color: 'var(--text-primary)', lineHeight: '1.5', fontWeight: 500 }}>
                      {activeCallDetail.callbackDetails}
                    </p>
                  )}
                </div>
              )}

              {/* AI Call Recap */}
              {(activeCallDetail.recapSummary || activeCallDetail.recapOutcome) && (
                <div style={{
                  padding: '12px',
                  borderRadius: '6px',
                  backgroundColor: 'var(--bg-secondary)',
                  border: '1px dashed var(--border-color)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px'
                }}>
                  <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                    ✨ Dialpad AI Call Recap
                  </span>
                  {activeCallDetail.recapSummary && (
                    <div>
                      <span style={{ fontSize: '10px', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '2px' }}>Summary</span>
                      <p style={{ margin: 0, fontSize: '11px', color: 'var(--text-primary)', lineHeight: '1.5' }}>{activeCallDetail.recapSummary}</p>
                    </div>
                  )}
                  {activeCallDetail.recapOutcome && (
                    <div style={{ marginTop: '4px' }}>
                      <span style={{ fontSize: '10px', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '2px' }}>Outcome</span>
                      <p style={{ margin: 0, fontSize: '11px', color: 'var(--text-primary)', lineHeight: '1.5' }}>{activeCallDetail.recapOutcome}</p>
                    </div>
                  )}
                </div>
              )}

              {/* Call Transcript Box */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)' }}>
                    📝 Dialpad AI Call Transcript
                  </span>
                  {!isEnriching && (
                    <button
                      onClick={() => handleManualEnrichTranscript(activeCallDetail, true)}
                      className="btn-secondary"
                      style={{ padding: '2px 8px', fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '4px', cursor: 'pointer' }}
                      title="Force query Dialpad API to retrieve AI transcript"
                    >
                      🔄 Refresh
                    </button>
                  )}
                </div>
                <div style={{
                  padding: '12px',
                  borderRadius: '6px',
                  backgroundColor: 'var(--bg-secondary)',
                  border: '1px solid var(--border-color)',
                  maxHeight: '220px',
                  overflowY: 'auto',
                  fontSize: '11px',
                  fontFamily: 'monospace',
                  whiteSpace: 'pre-line',
                  lineHeight: '1.6',
                  color: 'var(--text-primary)'
                }}>
                  {isEnriching ? (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '16px', color: 'var(--text-secondary)' }}>
                      <span className="loading-spinner" style={{ display: 'inline-block', width: '14px', height: '14px', border: '2px solid var(--border-color)', borderTopColor: 'var(--primary)', borderRadius: '50%', animation: 'spin 1s linear infinite' }}></span>
                      <span>Querying Dialpad API for transcript...</span>
                    </div>
                  ) : (() => {
                    const rawTranscript = (activeCallDetail.transcript || '').trim();
                    const isMissing = !rawTranscript || 
                      rawTranscript === 'No transcript generated yet.' || 
                      rawTranscript === 'Transcript is empty' ||
                      rawTranscript.startsWith('No transcript available') ||
                      rawTranscript.startsWith('No transcript generated');

                    if (isMissing) {
                      return (
                        <div style={{ padding: '8px 4px', color: 'var(--text-secondary)', fontFamily: 'sans-serif' }}>
                          <p style={{ margin: '0 0 6px 0', fontWeight: 600, color: 'var(--text-primary)' }}>
                            ℹ️ {rawTranscript || 'No transcript generated yet.'}
                          </p>
                          <span style={{ fontSize: '10px', color: 'var(--text-muted)', lineHeight: '1.4', display: 'block' }}>
                            Transcripts are produced by Dialpad AI for connected calls where Dialpad AI is enabled on the recruiter's license and recording was active.
                          </span>
                        </div>
                      );
                    }
                    return rawTranscript;
                  })()}
                </div>
              </div>

            </div>

            {/* Modal Footer */}
            <div style={{
              padding: '12px 16px',
              borderTop: '1px solid var(--border-color)',
              display: 'flex',
              justifyContent: 'flex-end',
              backgroundColor: 'var(--bg-secondary)'
            }}>
              <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                🔒 Dialpad transcription generated via Google AI Webhook integration.
              </span>
            </div>
          </div>
        </div>
      )}

      {/* 7. DRILL DOWN CALL LOGS MODAL POPUP */}
      {drillDownModal && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.6)',
          backdropFilter: 'blur(4px)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 999
        }}>
          <div className="card" style={{
            width: '90%',
            maxWidth: '900px',
            maxHeight: '85vh',
            borderRadius: '8px',
            border: '1px solid var(--border-color)',
            overflow: 'hidden',
            boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
            backgroundColor: 'var(--bg-primary)',
            display: 'flex',
            flexDirection: 'column'
          }}>
            {/* Modal Header */}
            <div style={{
              padding: '16px 20px',
              borderBottom: '1px solid var(--border-color)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              backgroundColor: 'var(--bg-secondary)'
            }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, textTransform: 'capitalize', color: 'var(--text-primary)' }}>
                  📊 {drillDownModal.staffName} — {drillDownModal.category === 'all' ? 'Total' : drillDownModal.category === 'over5m' ? '5Min+' : drillDownModal.category === 'over10m' ? '10Min+' : drillDownModal.category} Calls Audit
                </h3>
                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  📅 Date range: {drillDownModal.dateText}
                </span>
              </div>
              <button 
                onClick={() => setDrillDownModal(null)}
                className="btn-secondary"
                style={{ padding: '6px 12px', fontSize: '12px', fontWeight: 600 }}
              >
                ✕ Close
              </button>
            </div>

            {/* Modal Body */}
            <div style={{ padding: '20px', overflowY: 'auto', flex: 1 }}>
              {drillDownModal.isLoading ? (
                <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '200px', flexDirection: 'column', gap: '12px' }}>
                  <div style={{
                    width: '30px',
                    height: '30px',
                    borderRadius: '50%',
                    border: '3px solid var(--border-color)',
                    borderTopColor: 'var(--primary)',
                    animation: 'spin 1s linear infinite'
                  }}></div>
                  <span style={{ fontSize: '12px', color: 'var(--text-secondary)', fontWeight: 600 }}>Querying audit logs...</span>
                </div>
              ) : drillDownModal.calls.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-muted)' }}>
                  No call logs found for this selection.
                </div>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table className="table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                    <thead>
                      <tr style={{ textAlign: 'left', borderBottom: '2px solid var(--border-color)' }}>
                        <th style={{ padding: '10px 8px', color: 'var(--text-secondary)' }}>Time & Date</th>
                        <th style={{ padding: '10px 8px', color: 'var(--text-secondary)' }}>Direction</th>
                        <th style={{ padding: '10px 8px', color: 'var(--text-secondary)' }}>Contact</th>
                        <th style={{ padding: '10px 8px', color: 'var(--text-secondary)' }}>Type</th>
                        <th style={{ padding: '10px 8px', textAlign: 'center', color: 'var(--text-secondary)' }}>Duration</th>
                        <th style={{ padding: '10px 8px', color: 'var(--text-secondary)' }}>Disposition</th>
                        <th style={{ padding: '10px 8px', textAlign: 'center', color: 'var(--text-secondary)' }}>Audit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {drillDownModal.calls.map(call => (
                        <tr key={call.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                          <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                            {call.date} {call.time}
                          </td>
                          <td style={{ padding: '10px 8px' }}>
                            <span style={{
                              padding: '2px 6px',
                              borderRadius: '4px',
                              fontSize: '11px',
                              fontWeight: 600,
                              backgroundColor: call.direction === 'Inbound' ? 'rgba(16, 185, 129, 0.1)' : 'rgba(59, 130, 246, 0.1)',
                              color: call.direction === 'Inbound' ? 'var(--success)' : 'var(--primary)'
                            }}>
                              {call.direction}
                            </span>
                          </td>
                          <td style={{ padding: '10px 8px', fontWeight: 600 }}>
                            <CRMContactLink 
                              phone={call.externalNumber} 
                              defaultName={call.targetName} 
                              companyId={staffMap.get(call.staffId)?.companyId || currentUser?.companyId}
                              crmId={call.crmId}
                              crmRef={call.crmRef}
                              crmName={call.crmName}
                              crmType={call.crmType}
                              crmCompany={call.crmCompany}
                              classificationSource={call.classificationSource}
                              aiReason={call.aiReason}
                            />
                          </td>
                          <td style={{ padding: '10px 8px' }}>
                            <PartyTypeBadge 
                              targetType={call.targetType} 
                              classificationSource={call.classificationSource} 
                              crmId={call.crmId} 
                              crmRef={call.crmRef}
                              aiReason={call.aiReason} 
                              phone={call.externalNumber}
                              companyId={staffMap.get(call.staffId)?.companyId || currentUser?.companyId}
                            />
                          </td>
                          <td style={{ padding: '10px 8px', textAlign: 'center', fontWeight: 600 }}>
                            {formatDuration(call.duration)}
                          </td>
                          <td style={{ padding: '10px 8px', color: 'var(--text-secondary)' }}>
                            {call.disposition || <span style={{ color: 'var(--text-muted)', fontSize: '11px' }}>None</span>}
                            {call.isAlpha && (
                              <div style={{ marginTop: '4px' }}>
                                <span 
                                  title={call.alphaDetails || 'Commercial Alpha detected by AI'}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    padding: '2px 6px',
                                    borderRadius: '4px',
                                    fontSize: '9px',
                                    fontWeight: 700,
                                    backgroundColor: 'rgba(245, 158, 11, 0.15)',
                                    color: '#d97706',
                                    border: '1px solid rgba(245, 158, 11, 0.3)',
                                    cursor: 'help'
                                  }}
                                >
                                  ⚡ {call.alphaType || 'Alpha'}
                                </span>
                              </div>
                            )}
                            {call.isCallback && (
                              <div style={{ marginTop: '4px' }}>
                                <span 
                                  title={call.callbackDetails || 'Agreed callback detected by AI'}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    padding: '2px 6px',
                                    borderRadius: '4px',
                                    fontSize: '9px',
                                    fontWeight: 700,
                                    backgroundColor: 'rgba(59, 130, 246, 0.15)',
                                    color: 'var(--primary)',
                                    border: '1px solid rgba(59, 130, 246, 0.3)',
                                    cursor: 'help'
                                  }}
                                >
                                  📅 {call.callbackTimeframe || 'Callback'}
                                </span>
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '10px 8px', textAlign: 'center' }}>
                            <button
                              onClick={() => {
                                // Open the detail modal directly
                                setActiveCallDetail(call);
                              }}
                              className="btn-secondary"
                              style={{
                                padding: '4px 8px',
                                fontSize: '11px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                cursor: 'pointer'
                              }}
                            >
                              🎥 Listen
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            
            {/* Modal Footer */}
            <div style={{
              padding: '12px 20px',
              borderTop: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-secondary)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center'
            }}>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                Found {drillDownModal.calls.length} relevant calls
              </span>
              <button
                onClick={() => setDrillDownModal(null)}
                className="btn-secondary"
                style={{ padding: '6px 14px', fontSize: '12px', fontWeight: 600 }}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
