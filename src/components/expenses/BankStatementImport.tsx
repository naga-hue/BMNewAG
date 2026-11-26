import React, { useState, useMemo, useRef } from 'react';
import { UploadCloud, Grid, Trash2, CheckCircle2, Clock, Check, ArrowLeft, Search, RefreshCw, AlertCircle, FileText, Building2, Calendar, Plus, EyeOff, Eye, Ban } from 'lucide-react';
import * as XLSX from 'xlsx';
import { useBoundStore } from '../../store/useBoundStore';
import { parseAndStandardizeDate, symbolMap } from './shared';
import { FX_RATES, getHistoricalFxRate } from '../../utils/currency';
import { extractBankStatementFromPdf, isInternalContraTransfer, isIntercompanyTransfer } from '../../utils/pdfStatementParser';
import MultiSelectFilter from '../MultiSelectFilter';

interface BankStatementImportProps {
  onShowToast: (message: string, type: 'success' | 'warning' | 'info' | 'error') => void;
}

interface CategorizedRow {
  id: string;
  date: string;
  plMonth: string;
  payee: string;
  reference: string;
  amount: number;
  nominalCode: string;
  recipientType: string;
  recipientId: string;
  taxRate: number;
  allocationType: string;
  allocationTarget: string | string[];
  selectedStaffIds: string[];
  linkedPlacementId: string;
  isCredit: boolean;
  committed: boolean;
  ignored?: boolean;
  linkedPayrollCellId?: string | null;
  allocationMode?: string;
  manualAllocationShares?: Record<string, number>;
  fxRate?: number;
  amountGBP?: number;
  isContra?: boolean;
  isIntercompany?: boolean;
  bankAccountId?: string;
  bankCompanyId?: string;
  bankAccountRef?: string;
  currency?: string;
}

interface HeldBankStatement {
  id: string;
  bankAccountId: string;
  companyId: string;
  currency: string;
  fileName: string;
  uploadedAt: string;
  headers: string[];
  rawRows: string[][];
  columnMappings: Record<string, string>;
  dateFormat: 'UK' | 'US';
  amountMode?: 'single' | 'split';
  importScopeMode?: 'single' | 'multi_bank';
  latestStatementDate?: string;
  earliestStatementDate?: string;
  categorizedRows?: CategorizedRow[];
}

export function parseCurrencyToken(str: string): string {
  if (!str) return '';
  const clean = String(str).trim().toUpperCase();
  if (clean === 'EUR' || clean === '€' || clean.includes('EURO')) return 'EUR';
  if (clean === 'USD' || clean === '$' || clean.includes('DOLLAR')) return 'USD';
  if (clean === 'ZAR' || clean === 'R' || clean.includes('RAND')) return 'ZAR';
  if (clean === 'AED' || clean.includes('DIRHAM') || clean.includes('DHS')) return 'AED';
  if (clean === 'INR' || clean === '₹' || clean.includes('RUPEE')) return 'INR';
  if (clean === 'GBP' || clean === '£' || clean.includes('POUND') || clean.includes('STERLING')) return 'GBP';
  const match = clean.match(/\b(GBP|EUR|USD|ZAR|AED|INR)\b/);
  return match ? match[1] : '';
}

export function matchRowToBankAccount(
  bankText: string,
  currencyText: string,
  allBanks: any[],
  defaultBank: any
): any {
  if (!allBanks || allBanks.length === 0) return defaultBank;
  const cleanBank = (bankText || '').trim().toLowerCase();
  const parsedCur = parseCurrencyToken(currencyText) || parseCurrencyToken(bankText);

  // 1. Match by account number if present in bankText
  if (cleanBank) {
    const accNumMatch = allBanks.find(b => b.accountNumber && cleanBank.includes(String(b.accountNumber).toLowerCase().trim()));
    if (accNumMatch) return accNumMatch;
  }

  // 2. Match by exact or substring accountName or bankName
  if (cleanBank) {
    const nameMatches = allBanks.filter(b => {
      const bName = (b.bankName || '').toLowerCase().trim();
      const aName = (b.accountName || '').toLowerCase().trim();
      return (bName && cleanBank.includes(bName)) || (aName && cleanBank.includes(aName)) || (bName && aName && cleanBank.includes(`${bName} ${aName}`));
    });

    if (nameMatches.length === 1) {
      return nameMatches[0];
    }

    if (nameMatches.length > 1) {
      // If multiple match (e.g. multiple Wise accounts), disambiguate by currency
      if (parsedCur) {
        const curMatch = nameMatches.find(b => (b.currency || 'GBP').toUpperCase() === parsedCur);
        if (curMatch) return curMatch;
      }
      return nameMatches[0];
    }
  }

  // 3. Match by currency alone if parsedCur is provided and matches uniquely
  if (parsedCur) {
    const curMatches = allBanks.filter(b => (b.currency || 'GBP').toUpperCase() === parsedCur);
    if (curMatches.length === 1) {
      return curMatches[0];
    }
  }

  return defaultBank || allBanks[0];
}

export function parseBankAmount(val: any): { num: number; isNegative: boolean } {
  if (val === null || val === undefined) return { num: 0, isNegative: false };
  if (typeof val === 'number') {
    if (isNaN(val)) return { num: 0, isNegative: false };
    return { num: Math.abs(val), isNegative: val < 0 };
  }
  const str = String(val).trim();
  if (!str) return { num: 0, isNegative: false };

  // Detect negative indicators: leading/trailing minus, en-dash, parentheses (123.45), DR suffix/prefix
  const hasMinus = str.includes('-') || str.includes('–');
  const hasParens = (str.startsWith('(') && str.endsWith(')')) || (str.includes('(') && str.includes(')'));
  const hasDR = /\bdr\b/i.test(str);
  const hasCR = /\bcr\b/i.test(str);

  const cleanNumStr = str.replace(/[^0-9.]/g, '');
  const parsedVal = parseFloat(cleanNumStr) || 0;

  if (hasCR) {
    return { num: parsedVal, isNegative: false };
  }
  const isNegative = hasMinus || hasParens || hasDR;
  return { num: parsedVal, isNegative };
}

function formatDisplayDate(dStr?: string | null): string {
  if (!dStr) return '—';
  try {
    const parts = dStr.split('-');
    if (parts.length === 3) {
      const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      if (!isNaN(d.getTime())) {
        return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
      }
    }
    return dStr;
  } catch {
    return dStr || '—';
  }
}

function isRowCapturedInLedger(
  rowDate: string,
  rowAmount: number,
  rowPayee: string,
  rowRef: string,
  bankAccountId: string,
  ledgerExpenses: any[]
): boolean {
  if (!ledgerExpenses || ledgerExpenses.length === 0) return false;
  const absRowAmt = Math.abs(rowAmount);
  const cleanPayee = (rowPayee || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const cleanRef = (rowRef || '').toLowerCase().replace(/[^a-z0-9]/g, '');

  return ledgerExpenses.some((exp: any) => {
    if (exp.bankAccountId && exp.bankAccountId !== bankAccountId) return false;
    if (exp.date !== rowDate) return false;
    const expAmt = Math.abs(exp.amount);
    if (Math.abs(expAmt - absRowAmt) > 0.05) return false;
    const expPayee = (exp.payee || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const expRef = (exp.reference || exp.description || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (cleanPayee && (expPayee.includes(cleanPayee) || cleanPayee.includes(expPayee))) return true;
    if (cleanRef && (expRef.includes(cleanRef) || cleanRef.includes(expRef))) return true;
    return true;
  });
}

export function resolveAllocationTarget(
  targetText: string,
  comps: any[],
  depts: string[],
  staffList: any[]
): {
  allocationType: 'company' | 'department' | 'staff';
  allocationTarget: string | string[];
  selectedStaffIds?: string[];
} {
  if (!targetText || !targetText.trim()) {
    return { allocationType: 'company', allocationTarget: '' };
  }
  const clean = targetText.trim();
  const lower = clean.toLowerCase();

  // 1. Group / Corporate / All
  if (lower === 'group' || lower === 'all' || lower === 'corporate' || lower === 'all companies') {
    return { allocationType: 'company', allocationTarget: comps.map(c => c.id) };
  }

  // 2. Company matching (id, exact name, or partial)
  const matchedComp = comps.find(c => 
    c.id.toLowerCase() === lower || 
    c.name.toLowerCase() === lower ||
    c.name.toLowerCase().includes(lower) ||
    lower.includes(c.name.toLowerCase())
  );
  if (matchedComp) {
    return { allocationType: 'company', allocationTarget: [matchedComp.id] };
  }

  // Comma-separated companies
  if (clean.includes(',')) {
    const parts = clean.split(',').map(s => s.trim().toLowerCase());
    const matchedCompIds = comps
      .filter(c => parts.some(p => c.id.toLowerCase() === p || c.name.toLowerCase().includes(p) || p.includes(c.name.toLowerCase())))
      .map(c => c.id);
    if (matchedCompIds.length > 0) {
      return { allocationType: 'company', allocationTarget: matchedCompIds };
    }
  }

  // 3. Department matching
  const matchedDept = depts.find(d => 
    d.toLowerCase() === lower || 
    d.toLowerCase().includes(lower) || 
    lower.includes(d.toLowerCase())
  );
  if (matchedDept) {
    return { allocationType: 'department', allocationTarget: [matchedDept] };
  }

  // 4. Staff matching
  const matchedStaffMember = staffList.find(s => 
    s.id.toLowerCase() === lower || 
    s.fullName.toLowerCase() === lower ||
    s.fullName.toLowerCase().includes(lower)
  );
  if (matchedStaffMember) {
    return { allocationType: 'staff', allocationTarget: '', selectedStaffIds: [matchedStaffMember.id] };
  }

  // Fallback: Default to company allocation
  return { allocationType: 'company', allocationTarget: clean };
}

const EMPTY_ARRAY: any[] = [];

export default function BankStatementImport({ onShowToast }: BankStatementImportProps) {
  const companies = useBoundStore(state => state.companies) || EMPTY_ARRAY;
  const staff = useBoundStore(state => state.staff) || EMPTY_ARRAY;
  const vendors = useBoundStore(state => state.vendors) || EMPTY_ARRAY;
  const placements = useBoundStore(state => state.placements) || EMPTY_ARRAY;
  const nominalCodes = useBoundStore(state => state.nominalCodes) || EMPTY_ARRAY;
  const contracts = useBoundStore(state => state.contracts) || EMPTY_ARRAY;
  const assetAssignments = useBoundStore(state => state.assetAssignments) || EMPTY_ARRAY;
  const expenses = useBoundStore(state => state.expenses) || EMPTY_ARRAY;

  const updateExpense = useBoundStore(state => state.updateExpense);
  const saveExpense = updateExpense;
  const saveExpensesBatch = useBoundStore(state => state.saveExpensesBatch);
  const saveVendor = useBoundStore(state => state.saveVendor);
  const saveNominalCode = useBoundStore(state => state.saveNominalCode);
  const savePayrollRecord = useBoundStore(state => state.savePayrollRecord);
  const updatePlacement = useBoundStore(state => state.updatePlacement);

  const [importStep, setImportStep] = useState(1); // 1: upload, 2: mapping, 3: categorization desk
  const [activeViewMode, setActiveViewMode] = useState<'hub' | 'mapping' | 'desk'>('hub');
  const [hubCompanyFilter, setHubCompanyFilter] = useState('ALL');
  const [hubSearch, setHubSearch] = useState('');
  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const [heldStatements, setHeldStatements] = useState<Record<string, HeldBankStatement>>(() => {
    try {
      const saved = localStorage.getItem('bm-held-bank-statements');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const updateHeldStatements = (newMap: Record<string, HeldBankStatement>) => {
    setHeldStatements(newMap);
    try {
      localStorage.setItem('bm-held-bank-statements', JSON.stringify(newMap));
    } catch (err) {
      console.error('Failed to persist held bank statements:', err);
    }
  };

  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [dateFormat, setDateFormat] = useState<'UK' | 'US'>('UK');
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvRows, setCsvRows] = useState<string[][]>([]);
  const [columnMappings, setColumnMappings] = useState<Record<string, string>>({});
  const [amountMode, setAmountMode] = useState<'single' | 'split'>('single');
  const [importScopeMode, setImportScopeMode] = useState<'single' | 'multi_bank'>('single');

  // Categorization Desk Sorting & Filtering States
  const [deskSortField, setDeskSortField] = useState<string>('date');
  const [deskSortDirection, setDeskSortDirection] = useState<'asc' | 'desc'>('asc');
  const [deskTypeFilter, setDeskTypeFilter] = useState<'all' | 'debit' | 'credit'>('all');
  const [deskStatusFilter, setDeskStatusFilter] = useState<'active' | 'ignored' | 'all'>('active');
  const [deskBankFilter, setDeskBankFilter] = useState<string[]>(['all']);
  const [deskSearch, setDeskSearch] = useState('');
  const [selectedDeskRowIds, setSelectedDeskRowIds] = useState<string[]>([]);
  const [bulkNominalCode, setBulkNominalCode] = useState<string>('');
  const [bulkAllocTarget, setBulkAllocTarget] = useState<string>('');

  const [savedProfiles, setSavedProfiles] = useState<Record<string, Record<string, string>>>(() => {
    try {
      const saved = localStorage.getItem('bm-expenses-import-profiles');
      return saved ? JSON.parse(saved) : {
        'Default Bank Map': { date: 'Transaction Date', payee: 'Description', amount: 'Amount', reference: 'Reference' }
      };
    } catch {
      return {};
    }
  });
  const [newProfileName, setNewProfileName] = useState('');

  const [statementCompanyId, setStatementCompanyId] = useState('');
  const [statementBankAccountId, setStatementBankAccountId] = useState('');
  const [statementAccountRef, setStatementAccountRef] = useState('Main Current Account');
  const [statementCurrency, setStatementCurrency] = useState('GBP');
  const [statementFxRate, setStatementFxRate] = useState<number>(1.0);
  const [fxCalculationMode, setFxCalculationMode] = useState<'date' | 'fixed'>('date');
  const [isResolvingFx, setIsResolvingFx] = useState(false);
  const [categorizedRows, setCategorizedRows] = useState<CategorizedRow[]>([]);

  // Target allocation selector states
  const [allocatingRowId, setAllocatingRowId] = useState<string | null>(null);
  const [allocatingType, setAllocatingType] = useState('company');
  const [allocatingTarget, setAllocatingTarget] = useState<string[]>([]);
  const [allocatingStaffIds, setAllocatingStaffIds] = useState<string[]>([]);
  const [allocatingMode, setAllocatingMode] = useState('auto');
  const [allocatingManualShares, setAllocatingManualShares] = useState<Record<string, number>>({});
  const [allocationSearch, setAllocationSearch] = useState('');
  const [expandedSections, setExpandedSections] = useState({ company: true, department: false, staff: false });

  // Sales Placement linking states
  const [linkingRowId, setLinkingRowId] = useState<string | null>(null);
  const [linkingPlacementId, setLinkingPlacementId] = useState('');
  const [placementSearch, setPlacementSearch] = useState('');

  // Payroll linkage states
  const [linkingPayrollExpId, setLinkingPayrollExpId] = useState<string | null>(null);
  const [linkingStaffId, setLinkingStaffId] = useState('');
  const [linkingMonth, setLinkingMonth] = useState('2026-07');

  // Quick Nominals states
  const [quickAddNominalOpen, setQuickAddNominalOpen] = useState(false);
  const [quickAddRowId, setQuickAddRowId] = useState<string | null>(null);
  const [newNominalCodeId, setNewNominalCodeId] = useState('');
  const [newNominalCodeName, setNewNominalCodeName] = useState('');
  const [newNominalType, setNewNominalType] = useState('indirect');

  // Quick Vendor states
  const [quickVendorRowId, setQuickVendorRowId] = useState<string | null>(null);
  const [quickVendorName, setQuickVendorName] = useState('');
  const [quickVendorCategory, setQuickVendorCategory] = useState('Software License');

  const activeNominalCodes = useMemo(() => {
    return (nominalCodes || []).map((c: any) => {
      if (typeof c === 'string') {
        const parts = c.split(' - ');
        return { id: parts[0] || c, code: c, type: 'indirect' };
      }
      if (c && typeof c === 'object') {
        return {
          id: c.id || '',
          code: c.code || '',
          type: c.type || 'indirect'
        };
      }
      return null;
    }).filter((c): c is { id: string; code: string; type: string } => c !== null && !!c.code);
  }, [nominalCodes]);

  const allAvailableDepts = useMemo(() => {
    const depts: string[] = [];
    companies.forEach(c => {
      (c.departments || []).forEach((d: any) => {
        const name = d.name || d;
        if (name && !depts.includes(name)) depts.push(name);
      });
    });
    staff.forEach(s => {
      if (s.department && !depts.includes(s.department)) {
        depts.push(s.department);
      }
    });
    return depts.sort();
  }, [companies, staff]);

  // Recipient label resolver for sorting & filtering
  const getRowRecipientLabel = (row: CategorizedRow): string => {
    if (row.recipientType === 'vendor' && row.recipientId) {
      const v = vendors.find(item => item.id === row.recipientId);
      if (v) return v.name;
    }
    if (row.recipientType === 'staff' && row.recipientId) {
      const s = staff.find(item => item.id === row.recipientId);
      if (s) return s.fullName;
    }
    if (row.recipientType === 'company' && row.recipientId) {
      const c = companies.find(item => item.id === row.recipientId);
      if (c) return c.name;
    }
    return row.payee || 'General Recipient';
  };

  // Target allocation label resolver for sorting & filtering
  const getRowTargetLabel = (row: CategorizedRow): string => {
    if (row.allocationType === 'company') {
      const targets = Array.isArray(row.allocationTarget) ? row.allocationTarget : [row.allocationTarget].filter(Boolean);
      if (targets.length === 0) return 'Choose Company';
      const names = targets.map(tid => companies.find(c => c.id === tid)?.name).filter(Boolean);
      return names.join(', ') || 'Company';
    }
    if (row.allocationType === 'department') {
      const targets = Array.isArray(row.allocationTarget) ? row.allocationTarget : [row.allocationTarget].filter(Boolean);
      if (targets.length === 0) return 'Choose Dept';
      return targets.join(', ');
    }
    if (row.allocationType === 'staff') {
      const count = row.selectedStaffIds?.length || 0;
      if (count === 1) {
        const s = staff.find(st => st.id === row.selectedStaffIds[0]);
        if (s) return s.fullName;
      }
      return `${count} staff split${count !== 1 ? 's' : ''}`;
    }
    return 'Unallocated';
  };

  const deskCounts = useMemo(() => {
    const total = categorizedRows.length;
    const active = categorizedRows.filter(r => !r.ignored).length;
    const ignored = categorizedRows.filter(r => r.ignored).length;
    const debits = categorizedRows.filter(r => !r.isCredit && !r.ignored).length;
    const credits = categorizedRows.filter(r => r.isCredit && !r.ignored).length;
    const mapped = categorizedRows.filter(r => r.nominalCode && !r.ignored).length;
    const committed = categorizedRows.filter(r => r.committed).length;
    const uncommittedActive = categorizedRows.filter(r => !r.committed && !r.ignored).length;
    const uncommittedMapped = categorizedRows.filter(r => !r.committed && !r.ignored && !!r.nominalCode).length;
    const uncommittedUnmapped = uncommittedActive - uncommittedMapped;
    return { total, active, ignored, debits, credits, mapped, committed, uncommittedActive, uncommittedMapped, uncommittedUnmapped };
  }, [categorizedRows]);

  const allRegisteredBankAccounts = useMemo(() => {
    return companies.flatMap(c => 
      (c.bankAccounts || []).map(b => ({
        ...b,
        companyId: c.id,
        companyName: c.name,
        fullRef: `${b.bankName} - ${b.accountName}`
      }))
    );
  }, [companies]);

  const bankAccountCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    categorizedRows.forEach(r => {
      const bId = r.bankAccountId || 'unassigned';
      counts[bId] = (counts[bId] || 0) + 1;
    });
    return counts;
  }, [categorizedRows]);

  const importDeskBankOptions = useMemo(() => {
    return [
      { value: 'all', label: `All Bank Accounts (${deskCounts.total})` },
      ...allRegisteredBankAccounts.map(b => {
        const count = bankAccountCounts[b.id] || 0;
        return {
          value: b.id,
          label: `${b.bankName} - ${b.accountName} (${b.currency})${count > 0 ? ` (${count})` : ''}`
        };
      })
    ];
  }, [allRegisteredBankAccounts, bankAccountCounts, deskCounts.total]);

  const sortedAndFilteredCategorizedRows = useMemo(() => {
    let list = [...categorizedRows];

    // Filter by status: active | ignored | all
    if (deskStatusFilter === 'active') {
      list = list.filter(r => !r.ignored);
    } else if (deskStatusFilter === 'ignored') {
      list = list.filter(r => r.ignored);
    }

    // Filter by direction: all | debit | credit
    if (deskTypeFilter === 'debit') {
      list = list.filter(r => !r.isCredit);
    } else if (deskTypeFilter === 'credit') {
      list = list.filter(r => r.isCredit);
    }

    // Filter by bank account
    if (!deskBankFilter.includes('all') && !deskBankFilter.includes('ALL')) {
      list = list.filter(r => r.bankAccountId && deskBankFilter.includes(r.bankAccountId));
    }

    // Filter by text search query
    if (deskSearch.trim()) {
      const q = deskSearch.toLowerCase().trim();
      list = list.filter(r => {
        const recLabel = getRowRecipientLabel(r).toLowerCase();
        const tgtLabel = getRowTargetLabel(r).toLowerCase();
        const payee = (r.payee || '').toLowerCase();
        const ref = (r.reference || '').toLowerCase();
        const nominal = (r.nominalCode || '').toLowerCase();
        const date = (r.date || '').toLowerCase();
        const bankRef = (r.bankAccountRef || '').toLowerCase();
        const cur = (r.currency || '').toLowerCase();
        const amountStr = String(Math.abs(r.amount));
        return (
          payee.includes(q) ||
          ref.includes(q) ||
          nominal.includes(q) ||
          recLabel.includes(q) ||
          tgtLabel.includes(q) ||
          date.includes(q) ||
          bankRef.includes(q) ||
          cur.includes(q) ||
          amountStr.includes(q)
        );
      });
    }

    // Sort rows dynamically
    list.sort((a, b) => {
      let valA: any = '';
      let valB: any = '';

      switch (deskSortField) {
        case 'status': {
          valA = a.committed ? 3 : a.ignored ? 0 : a.nominalCode ? 2 : 1;
          valB = b.committed ? 3 : b.ignored ? 0 : b.nominalCode ? 2 : 1;
          break;
        }
        case 'date': {
          valA = a.date || '';
          valB = b.date || '';
          break;
        }
        case 'bankAccount': {
          valA = (a.bankAccountRef || '').toLowerCase();
          valB = (b.bankAccountRef || '').toLowerCase();
          break;
        }
        case 'payee':
        case 'description': {
          valA = (a.payee || '').toLowerCase();
          valB = (b.payee || '').toLowerCase();
          break;
        }
        case 'reference': {
          valA = (a.reference || '').toLowerCase();
          valB = (b.reference || '').toLowerCase();
          break;
        }
        case 'amount': {
          valA = Math.abs(a.amount);
          valB = Math.abs(b.amount);
          break;
        }
        case 'type': {
          valA = a.isCredit ? 1 : 0;
          valB = b.isCredit ? 1 : 0;
          break;
        }
        case 'plMonth': {
          valA = a.plMonth || '';
          valB = b.plMonth || '';
          break;
        }
        case 'nominal': {
          valA = (a.nominalCode || '').toLowerCase();
          valB = (b.nominalCode || '').toLowerCase();
          break;
        }
        case 'recipient': {
          valA = getRowRecipientLabel(a).toLowerCase();
          valB = getRowRecipientLabel(b).toLowerCase();
          break;
        }
        case 'target': {
          valA = getRowTargetLabel(a).toLowerCase();
          valB = getRowTargetLabel(b).toLowerCase();
          break;
        }
        case 'taxRate': {
          valA = a.taxRate ?? 0;
          valB = b.taxRate ?? 0;
          break;
        }
        default: {
          valA = a.date || '';
          valB = b.date || '';
          break;
        }
      }

      if (typeof valA === 'number' && typeof valB === 'number') {
        return deskSortDirection === 'asc' ? valA - valB : valB - valA;
      }
      return deskSortDirection === 'asc'
        ? String(valA).localeCompare(String(valB))
        : String(valB).localeCompare(String(valA));
    });

    return list;
  }, [categorizedRows, deskTypeFilter, deskSearch, deskSortField, deskSortDirection, vendors, staff, companies]);

  const handleToggleRowDirection = (rowId: string) => {
    setCategorizedRows(prev => prev.map(r => {
      if (r.id === rowId) {
        const nextCredit = !r.isCredit;
        const nextAmt = nextCredit ? Math.abs(r.amount) : -Math.abs(r.amount);
        return {
          ...r,
          isCredit: nextCredit,
          amount: nextAmt,
          linkedPlacementId: nextCredit ? r.linkedPlacementId : ''
        };
      }
      return r;
    }));
  };

  const handleSort = (field: string) => {
    if (deskSortField === field) {
      setDeskSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setDeskSortField(field);
      setDeskSortDirection('asc');
    }
  };

  const renderSortHeader = (field: string, title: string, align: 'left' | 'right' | 'center' = 'left') => {
    const isActive = deskSortField === field;
    return (
      <th
        onClick={() => handleSort(field)}
        style={{
          cursor: 'pointer',
          userSelect: 'none',
          textAlign: align,
          color: isActive ? 'var(--primary)' : 'inherit',
          backgroundColor: isActive ? 'rgba(99, 102, 241, 0.08)' : undefined,
          whiteSpace: 'nowrap',
          padding: '8px 10px',
          transition: 'all 0.15s ease'
        }}
        title={`Click to sort by ${title}`}
      >
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', justifyContent: align === 'right' ? 'flex-end' : align === 'center' ? 'center' : 'flex-start' }}>
          <span>{title}</span>
          <span style={{ fontSize: '11px', opacity: isActive ? 1 : 0.35, color: isActive ? 'var(--primary)' : 'inherit' }}>
            {isActive ? (deskSortDirection === 'asc' ? '▲' : '▼') : '↕'}
          </span>
        </div>
      </th>
    );
  };

  // Comprehensive Bank Statements Queue & Books Reconciliation Status List
  const allEnrichedBankAccounts = useMemo(() => {
    const list: any[] = [];

    companies.forEach((c: any) => {
      const banks = c.bankAccounts || [];
      banks.forEach((b: any) => {
        const held = heldStatements[b.id];
        
        // Ledger expenses for this bank account
        const ledgerExpenses = expenses.filter((e: any) => 
          e.bankAccountId === b.id || (e.bankCompanyId === c.id && e.currency === b.currency)
        );

        const ledgerDates = ledgerExpenses.map((e: any) => e.date).filter(Boolean).sort();
        const latestLedgerDate = ledgerDates.length > 0 ? ledgerDates[ledgerDates.length - 1] : null;

        let latestStatementDate: string | null = null;
        let earliestStatementDate: string | null = null;
        let totalTransactions = 0;
        let capturedTransactions = 0;

        if (held) {
          totalTransactions = held.categorizedRows?.length || held.rawRows?.length || 0;
          latestStatementDate = held.latestStatementDate || null;
          earliestStatementDate = held.earliestStatementDate || null;

          // If date bounds weren't pre-computed, compute them from rawRows
          if (!latestStatementDate && held.rawRows && held.headers) {
            const dateCol = held.columnMappings?.date || held.headers.find((h: string) => h.toLowerCase().includes('date'));
            if (dateCol) {
              const colIdx = held.headers.indexOf(dateCol);
              if (colIdx > -1) {
                const dates = held.rawRows.map((r: any[]) => parseAndStandardizeDate(r[colIdx], held.dateFormat || 'UK')).filter(Boolean).sort();
                if (dates.length > 0) {
                  earliestStatementDate = dates[0];
                  latestStatementDate = dates[dates.length - 1];
                }
              }
            }
          }

          // Check captured count
          if (held.categorizedRows && held.categorizedRows.length > 0) {
            capturedTransactions = held.categorizedRows.filter((r: any) => 
              r.committed || isRowCapturedInLedger(r.date, r.amount, r.payee, r.reference, b.id, ledgerExpenses)
            ).length;
          } else if (held.rawRows && held.headers) {
            const dateCol = held.columnMappings?.date || held.headers.find((h: string) => h.toLowerCase().includes('date'));
            const amtCol = held.columnMappings?.amount || held.headers.find((h: string) => h.toLowerCase().includes('amount') || h.toLowerCase().includes('value'));
            const payeeCol = held.columnMappings?.payee || held.headers.find((h: string) => h.toLowerCase().includes('desc') || h.toLowerCase().includes('payee'));
            const refCol = held.columnMappings?.reference || held.headers.find((h: string) => h.toLowerCase().includes('ref'));

            const dIdx = dateCol ? held.headers.indexOf(dateCol) : -1;
            const aIdx = amtCol ? held.headers.indexOf(amtCol) : -1;
            const pIdx = payeeCol ? held.headers.indexOf(payeeCol) : -1;
            const rIdx = refCol ? held.headers.indexOf(refCol) : -1;

            if (dIdx > -1 && aIdx > -1) {
              capturedTransactions = held.rawRows.filter((r: any[]) => {
                const stdDate = parseAndStandardizeDate(r[dIdx], held.dateFormat || 'UK');
                const amt = Number(String(r[aIdx]).replace(/[^0-9.-]/g, '')) || 0;
                const payee = pIdx > -1 ? r[pIdx] : '';
                const ref = rIdx > -1 ? r[rIdx] : '';
                return isRowCapturedInLedger(stdDate, amt, payee, ref, b.id, ledgerExpenses);
              }).length;
            }
          }
        }

        const pendingTransactions = Math.max(0, totalTransactions - capturedTransactions);
        const capturePct = totalTransactions > 0 ? Math.round((capturedTransactions / totalTransactions) * 100) : 0;

        let status: 'fully_captured' | 'partially_captured' | 'unprocessed' | 'no_statement' = 'no_statement';
        if (held) {
          if (totalTransactions > 0 && capturedTransactions >= totalTransactions) {
            status = 'fully_captured';
          } else if (capturedTransactions > 0) {
            status = 'partially_captured';
          } else {
            status = 'unprocessed';
          }
        }

        list.push({
          bankId: b.id,
          companyId: c.id,
          companyName: c.name,
          bankName: b.bankName,
          accountName: b.accountName,
          accountNumber: b.accountNumber,
          sortCode: b.sortCode,
          currency: b.currency || 'GBP',
          heldStatement: held,
          latestLedgerDate,
          latestStatementDate,
          earliestStatementDate,
          totalTransactions,
          capturedTransactions,
          pendingTransactions,
          capturePct,
          status
        });
      });
    });

    return list;
  }, [companies, expenses, heldStatements]);

  const handleTriggerUploadForBank = (bankId: string) => {
    if (fileInputRefs.current[bankId]) {
      fileInputRefs.current[bankId]?.click();
    }
  };

  const handleBankFileChange = async (e: React.ChangeEvent<HTMLInputElement>, bank: any) => {
    if (e.target.files && e.target.files.length > 0) {
      for (const file of Array.from(e.target.files)) {
        await processBankStatementFile(file, bank.bankId, bank.companyId, bank.currency);
      }
      e.target.value = '';
    }
  };

  const handleOpenDeskForBank = (bankItem: any) => {
    const held = heldStatements[bankItem.bankId];
    if (!held) {
      onShowToast("No statement uploaded for this bank account yet. Please click 'Choose Statement' first.", "warning");
      return;
    }

    setStatementCompanyId(bankItem.companyId);
    setStatementBankAccountId(bankItem.bankId);
    setStatementAccountRef(`${bankItem.bankName} - ${bankItem.accountName}`);
    setStatementCurrency(bankItem.currency || 'GBP');
    setStatementFxRate(FX_RATES[bankItem.currency] || (bankItem.currency === 'AED' ? 0.21 : 1.0));
    setCsvHeaders(held.headers || []);
    setCsvRows(held.rawRows || []);
    setCsvFile({ name: held.fileName } as any);
    setDateFormat(held.dateFormat || 'UK');
    setColumnMappings(held.columnMappings || {});
    const detectedMode = held.amountMode || (held.columnMappings?.debit && held.columnMappings?.credit ? 'split' : 'single');
    setAmountMode(detectedMode);

    if (held.categorizedRows && held.categorizedRows.length > 0) {
      setCategorizedRows(held.categorizedRows);
      setActiveViewMode('desk');
      setImportStep(3);
    } else {
      setActiveViewMode('mapping');
      setImportStep(2);
    }
  };

  const handleClearStatementForBank = (bankId: string) => {
    const target = allEnrichedBankAccounts.find(b => b.bankId === bankId);
    const bankLabel = target ? `${target.bankName} - ${target.accountName}` : 'this bank account';
    if (window.confirm(`Are you sure you want to remove the held statement for ${bankLabel} from the queue?`)) {
      const updated = { ...heldStatements };
      delete updated[bankId];
      updateHeldStatements(updated);
      onShowToast("Held statement removed from queue.", "info");
    }
  };

  const handleClearAllStatementsAndDesk = () => {
    if (window.confirm("⚠️ Are you sure you want to completely clear the Categorization Desk and all held statements?\n\nThis will remove all uploaded rows from memory and local storage so you can start a fresh upload.")) {
      updateHeldStatements({});
      setCategorizedRows([]);
      setSelectedDeskRowIds([]);
      setCsvFile(null);
      setCsvRows([]);
      setCsvHeaders([]);
      setColumnMappings({});
      localStorage.removeItem('bm-held-bank-statements');
      setImportStep(1);
      setActiveViewMode('hub');
      onShowToast("Categorization desk and held statements have been cleared.", "info");
    }
  };

  const handleBackToHub = () => {
    // Save working state back to held statement if active
    if (statementBankAccountId && heldStatements[statementBankAccountId]) {
      const updatedHeld = {
        ...heldStatements[statementBankAccountId],
        categorizedRows,
        columnMappings,
        dateFormat,
        amountMode
      };
      const updated = { ...heldStatements, [statementBankAccountId]: updatedHeld };
      updateHeldStatements(updated);
    }
    setActiveViewMode('hub');
    setImportStep(1);
  };

  const filteredBankAccounts = useMemo(() => {
    return allEnrichedBankAccounts.filter((b: any) => {
      if (hubCompanyFilter !== 'ALL' && b.companyId !== hubCompanyFilter) return false;
      if (hubSearch.trim()) {
        const q = hubSearch.toLowerCase().trim();
        const str = `${b.companyName} ${b.bankName} ${b.accountName} ${b.currency} ${b.accountNumber || ''} ${b.heldStatement?.fileName || ''}`.toLowerCase();
        if (!str.includes(q)) return false;
      }
      return true;
    });
  }, [allEnrichedBankAccounts, hubCompanyFilter, hubSearch]);

  const hubTotals = useMemo(() => {
    const totalAccounts = allEnrichedBankAccounts.length;
    const statementsHeld = allEnrichedBankAccounts.filter((b: any) => b.heldStatement).length;
    const totalTransactions = allEnrichedBankAccounts.reduce((sum: number, b: any) => sum + b.totalTransactions, 0);
    const capturedTransactions = allEnrichedBankAccounts.reduce((sum: number, b: any) => sum + b.capturedTransactions, 0);
    const pendingTransactions = allEnrichedBankAccounts.reduce((sum: number, b: any) => sum + b.pendingTransactions, 0);
    const overallPct = totalTransactions > 0 ? Math.round((capturedTransactions / totalTransactions) * 100) : 0;
    return { totalAccounts, statementsHeld, totalTransactions, capturedTransactions, pendingTransactions, overallPct };
  }, [allEnrichedBankAccounts]);



  const handleParsedStatementData = (
    file: File,
    headers: string[],
    rows: string[][],
    targetBankAccountId?: string,
    targetCompanyId?: string,
    targetCurrency?: string
  ) => {
    if (rows.length === 0 || headers.length === 0) {
      onShowToast("No valid transaction rows found in file.", "warning");
      return;
    }

    // Auto-detect columns
    const initialMap: Record<string, string> = {};
    const mappingsList = [
      { key: 'date', labels: ['date', 'transaction date', 'booking date', 'val date', 'posted date', 'trans date'] },
      { key: 'payee', labels: ['description', 'payee', 'beneficiary', 'details', 'name', 'narrative', 'party', 'counterparty'] },
      { key: 'amount', labels: ['amount', 'value', 'transaction amount', 'net amount', 'price'] },
      { key: 'debit', labels: ['paid out', 'debit', 'withdrawals', 'payments', 'debits', 'money out', 'out'] },
      { key: 'credit', labels: ['paid in', 'credit', 'deposits', 'receipts', 'credits', 'money in', 'in'] },
      { key: 'reference', labels: ['reference', 'memo', 'ref', 'narrative', 'payment reference', 'type', 'id'] },
      { key: 'nominal', labels: ['nominal', 'category', 'nominal code', 'account code', 'code'] },
      { key: 'allocationTarget', labels: ['allocation target', 'allocation center', 'allocation centre', 'target location', 'allocation', 'target', 'cost centre', 'cost center', 'department', 'company target', 'entity', 'business unit'] },
      { key: 'bankAccount', labels: ['bank', 'bank account', 'account name', 'account number', 'bank name', 'account no', 'account', 'source'] },
      { key: 'currency', labels: ['currency', 'curr', 'ccy', 'iso', 'cur', 'valuta'] }
    ];

    mappingsList.forEach(m => {
      const idx = headers.findIndex(h => h && m.labels.some(lbl => h.toLowerCase() === lbl.toLowerCase() || h.toLowerCase().includes(lbl.toLowerCase())));
      if (idx > -1) initialMap[m.key] = headers[idx];
    });

    // If bankAccount or currency column is found, automatically suggest multi_bank scope
    if (initialMap.bankAccount || initialMap.currency) {
      setImportScopeMode('multi_bank');
    }

    const hasSplitColumns = Boolean(initialMap.debit && initialMap.credit);
    const detectedMode: 'single' | 'split' = hasSplitColumns ? 'split' : 'single';
    setAmountMode(detectedMode);

    // Compute statement date range
    let earliestDate = '';
    let latestDate = '';
    const dateCol = initialMap.date || headers.find(h => h.toLowerCase().includes('date'));
    if (dateCol) {
      const dIdx = headers.indexOf(dateCol);
      if (dIdx > -1) {
        const dates = rows.map(r => parseAndStandardizeDate(r[dIdx], dateFormat)).filter(Boolean).sort();
        if (dates.length > 0) {
          earliestDate = dates[0];
          latestDate = dates[dates.length - 1];
        }
      }
    }

    if (targetBankAccountId) {
      const existingHeld = heldStatements[targetBankAccountId];
      let finalRows = rows;
      let finalFileName = file.name;
      let finalEarliest = earliestDate;
      let finalLatest = latestDate;

      if (existingHeld && existingHeld.rawRows && existingHeld.rawRows.length > 0) {
        // If appending multi-month statements, deduplicate rows
        const existingKeySet = new Set(existingHeld.rawRows.map(r => r.join('|~|')));
        const newUniqueRows = rows.filter(r => !existingKeySet.has(r.join('|~|')));
        finalRows = [...existingHeld.rawRows, ...newUniqueRows];
        finalFileName = existingHeld.fileName.includes(file.name) 
          ? existingHeld.fileName 
          : `${existingHeld.fileName}, ${file.name}`;
        
        if (existingHeld.earliestStatementDate && (!finalEarliest || existingHeld.earliestStatementDate < finalEarliest)) {
          finalEarliest = existingHeld.earliestStatementDate;
        }
        if (existingHeld.latestStatementDate && (!finalLatest || existingHeld.latestStatementDate > finalLatest)) {
          finalLatest = existingHeld.latestStatementDate;
        }
      }

      // Store directly into multi-bank held queue!
      const newHeld: HeldBankStatement = {
        id: existingHeld?.id || `stmt-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
        bankAccountId: targetBankAccountId,
        companyId: targetCompanyId || '',
        currency: targetCurrency || 'GBP',
        fileName: finalFileName,
        uploadedAt: new Date().toISOString(),
        headers,
        rawRows: finalRows,
        columnMappings: initialMap,
        dateFormat,
        amountMode: detectedMode,
        latestStatementDate: finalLatest,
        earliestStatementDate: finalEarliest,
        categorizedRows: []
      };
      const updated = { ...heldStatements, [targetBankAccountId]: newHeld };
      updateHeldStatements(updated);
      onShowToast(`Uploaded statement "${file.name}" (total ${finalRows.length} transactions, ${formatDisplayDate(finalEarliest)} to ${formatDisplayDate(finalLatest)})!`, "success");
    } else {
      // General upload -> load into current import session (appending if already present)
      setCsvHeaders(headers);
      setCsvRows(prev => {
        if (prev && prev.length > 0) {
          const existingKeySet = new Set(prev.map(r => r.join('|~|')));
          const newUnique = rows.filter(r => !existingKeySet.has(r.join('|~|')));
          return [...prev, ...newUnique];
        }
        return rows;
      });
      setCsvFile(file);
      setColumnMappings(initialMap);
      setActiveViewMode('mapping');
      setImportStep(2);
    }
  };

  const processBankStatementFile = async (
    file: File, 
    targetBankAccountId?: string, 
    targetCompanyId?: string, 
    targetCurrency?: string
  ) => {
    const isPdf = file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';
    const isExcel = file.name.endsWith('.xlsx') || file.name.endsWith('.xls');

    if (isPdf) {
      try {
        const extracted = await extractBankStatementFromPdf(file);
        if (extracted.rows.length === 0) {
          onShowToast("No transaction rows could be extracted from this PDF statement.", "warning");
          return;
        }
        handleParsedStatementData(file, extracted.headers, extracted.rows, targetBankAccountId, targetCompanyId, targetCurrency || extracted.detectedCurrency);
      } catch (err: any) {
        onShowToast(`Failed to parse PDF statement: ${err.message}`, "error");
      }
      return;
    }

    const reader = new FileReader();

    reader.onload = (event) => {
      try {
        let headers: string[] = [];
        let rows: string[][] = [];

        if (isExcel) {
          const data = new Uint8Array(event.target?.result as ArrayBuffer);
          const workbook = XLSX.read(data, { type: 'array', cellDates: true });
          const firstSheetName = workbook.SheetNames[0];
          if (!firstSheetName) {
            onShowToast("Excel statement file contains no worksheets.", "warning");
            return;
          }
          const worksheet = workbook.Sheets[firstSheetName];
          const sheetData = XLSX.utils.sheet_to_json<any[]>(worksheet, { header: 1, raw: false, dateNF: 'yyyy-mm-dd' });

          if (!sheetData || sheetData.length < 2) {
            onShowToast("Excel statement file is empty or invalid.", "warning");
            return;
          }

          // Find the header row (first row with at least 2 non-empty cells)
          let headerRowIdx = 0;
          while (headerRowIdx < sheetData.length) {
            const row = sheetData[headerRowIdx];
            if (row && Array.isArray(row) && row.filter(c => c !== undefined && c !== null && String(c).trim() !== '').length >= 2) {
              break;
            }
            headerRowIdx++;
          }

          if (headerRowIdx >= sheetData.length) {
            onShowToast("Could not find table headers in the Excel file.", "warning");
            return;
          }

          headers = (sheetData[headerRowIdx] || []).map((h: any) => String(h || '').trim()).filter(Boolean);
          const rawRows = sheetData.slice(headerRowIdx + 1);

          rows = rawRows
            .filter((r: any[]) => r && Array.isArray(r) && r.some((cell: any) => cell !== undefined && cell !== null && String(cell).trim() !== ''))
            .map((r: any[]) => {
              return headers.map((_, colIdx) => String(r[colIdx] !== undefined && r[colIdx] !== null ? r[colIdx] : '').trim());
            });
        } else {
          // Plain Text / CSV Parsing
          const text = event.target?.result as string;
          const lines = text.split(/\r?\n/).filter(line => line.trim() !== '');
          if (lines.length < 2) {
            onShowToast("Bank statement file is empty or invalid.", "warning");
            return;
          }

          // Simple CSV line parser
          const parseCSVLine = (txt: string) => {
            const result: string[] = [];
            let startIdx = 0;
            let insideQuotes = false;
            for (let i = 0; i < txt.length; i++) {
              const char = txt[i];
              if (char === '"') insideQuotes = !insideQuotes;
              else if (char === ',' && !insideQuotes) {
                let val = txt.substring(startIdx, i).trim();
                if (val.startsWith('"') && val.endsWith('"')) val = val.substring(1, val.length - 1);
                result.push(val);
                startIdx = i + 1;
              }
            }
            let lastVal = txt.substring(startIdx).trim();
            if (lastVal.startsWith('"') && lastVal.endsWith('"')) lastVal = lastVal.substring(1, lastVal.length - 1);
            result.push(lastVal);
            return result;
          };

          headers = parseCSVLine(lines[0]);
          for (let i = 1; i < lines.length; i++) {
            const cols = parseCSVLine(lines[i]);
            if (cols.length === headers.length) {
              rows.push(cols);
            }
          }
        }

        handleParsedStatementData(file, headers, rows, targetBankAccountId, targetCompanyId, targetCurrency);
      } catch (err: any) {
        console.error("Error processing statement file:", err);
        onShowToast(`Failed to parse file: ${err.message || 'Unknown error'}`, "error");
      }
    };

    if (isExcel) {
      reader.readAsArrayBuffer(file);
    } else {
      reader.readAsText(file);
    }
  };

  const handleCSVDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      for (const file of Array.from(e.dataTransfer.files)) {
        await processBankStatementFile(file);
      }
    }
  };

  const handleCSVSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      for (const file of Array.from(e.target.files)) {
        await processBankStatementFile(file);
      }
      e.target.value = '';
    }
  };

  const handleApplyBankMappings = async () => {
    const activeCompanyId = statementCompanyId || (companies[0] ? companies[0].id : '');
    const activeCompany = companies.find(c => c.id === activeCompanyId);
    const activeCompanyBanks = activeCompany?.bankAccounts || [];

    if (activeCompanyBanks.length > 0 && !statementBankAccountId) {
      onShowToast("Please select a registered bank account for the statement import.", "warning");
      return;
    }

    if (!columnMappings.date || !columnMappings.payee) {
      onShowToast("Please map the required Date and Payee fields.", "warning");
      return;
    }

    if (amountMode === 'single' && !columnMappings.amount) {
      onShowToast("Please map the Value Amount column.", "warning");
      return;
    }

    if (amountMode === 'split' && !columnMappings.debit && !columnMappings.credit) {
      onShowToast("Please map at least one of Paid Out (Debit) or Paid In (Credit) columns.", "warning");
      return;
    }

    const dateColIdx = csvHeaders.indexOf(columnMappings.date);
    const payeeColIdx = csvHeaders.indexOf(columnMappings.payee);
    const amountColIdx = amountMode === 'single' && columnMappings.amount ? csvHeaders.indexOf(columnMappings.amount) : -1;
    const debitColIdx = amountMode === 'split' && columnMappings.debit ? csvHeaders.indexOf(columnMappings.debit) : -1;
    const creditColIdx = amountMode === 'split' && columnMappings.credit ? csvHeaders.indexOf(columnMappings.credit) : -1;
    const refColIdx = columnMappings.reference ? csvHeaders.indexOf(columnMappings.reference) : -1;
    const nominalColIdx = columnMappings.nominal ? csvHeaders.indexOf(columnMappings.nominal) : -1;
    const allocTargetColIdx = columnMappings.allocationTarget ? csvHeaders.indexOf(columnMappings.allocationTarget) : -1;
    const bankAccountColIdx = columnMappings.bankAccount ? csvHeaders.indexOf(columnMappings.bankAccount) : -1;
    const currencyColIdx = columnMappings.currency ? csvHeaders.indexOf(columnMappings.currency) : -1;

    const defaultBank = allRegisteredBankAccounts.find(b => b.id === statementBankAccountId) || allRegisteredBankAccounts[0];

    setIsResolvingFx(true);

    // Multi-bank & Multi-currency resolution:
    // Determine unique non-GBP currency + date pairs across all rows
    const dateRateCache: Record<string, number> = {};
    const fxLookupPairs = new Set<string>();

    csvRows.forEach(row => {
      const dStr = parseAndStandardizeDate(row[dateColIdx], dateFormat);
      const rowBankText = bankAccountColIdx > -1 ? row[bankAccountColIdx] || '' : '';
      const rawCurText = currencyColIdx > -1 ? row[currencyColIdx] || '' : '';
      const parsedCur = rawCurText ? parseCurrencyToken(rawCurText) : '';
      const matchedB = (importScopeMode === 'multi_bank' || bankAccountColIdx > -1 || currencyColIdx > -1)
        ? matchRowToBankAccount(rowBankText, parsedCur, allRegisteredBankAccounts, defaultBank)
        : defaultBank;
      const effectiveCur = parsedCur || matchedB?.currency || statementCurrency || 'GBP';
      if (effectiveCur !== 'GBP' && dStr) {
        fxLookupPairs.add(`${effectiveCur}_${dStr}`);
      }
    });

    if (fxLookupPairs.size > 0 && fxCalculationMode === 'date') {
      await Promise.all(Array.from(fxLookupPairs).map(async (key) => {
        const [cur, dStr] = key.split('_');
        try {
          const rate = await getHistoricalFxRate(cur, dStr);
          dateRateCache[key] = rate;
        } catch {
          dateRateCache[key] = (cur === statementCurrency ? statementFxRate : 0) || FX_RATES[cur] || 1.0;
        }
      }));
    } else if (fxCalculationMode === 'fixed' && statementCurrency !== 'GBP') {
      csvRows.forEach(r => {
        const dStr = parseAndStandardizeDate(r[dateColIdx], dateFormat);
        if (dStr) dateRateCache[`${statementCurrency}_${dStr}`] = statementFxRate;
      });
    }

    setIsResolvingFx(false);

    const parsedRows = csvRows.map((row, idx) => {
      const dateVal = row[dateColIdx] || '';
      const payeeVal = row[payeeColIdx] || '';
      const refVal = refColIdx > -1 ? row[refColIdx] || '' : '';
      const nominalVal = nominalColIdx > -1 ? row[nominalColIdx] || '' : '';

      let amtVal = 0;
      let isCredit = false;

      if (amountMode === 'split') {
        const creditParsed = creditColIdx > -1 ? parseBankAmount(row[creditColIdx]) : { num: 0, isNegative: false };
        const debitParsed = debitColIdx > -1 ? parseBankAmount(row[debitColIdx]) : { num: 0, isNegative: false };

        if (creditParsed.num > 0) {
          amtVal = creditParsed.num;
          isCredit = true;
        } else if (debitParsed.num > 0) {
          amtVal = -debitParsed.num;
          isCredit = false;
        } else {
          amtVal = 0;
          isCredit = false;
        }
      } else {
        const parsed = amountColIdx > -1 ? parseBankAmount(row[amountColIdx]) : { num: 0, isNegative: false };
        if (parsed.isNegative) {
          amtVal = -parsed.num;
          isCredit = false;
        } else {
          amtVal = parsed.num;
          isCredit = true;
        }
      }
      
      const standardizedDate = parseAndStandardizeDate(dateVal, dateFormat);
      const yyyymm = standardizedDate ? standardizedDate.substring(0, 7) : new Date().toISOString().substring(0, 7);

      // Determine Bank Account and Currency for this specific row
      const rowBankText = bankAccountColIdx > -1 ? row[bankAccountColIdx] || '' : '';
      const rawCurText = currencyColIdx > -1 ? row[currencyColIdx] || '' : '';
      const parsedCur = rawCurText ? parseCurrencyToken(rawCurText) : '';
      const matchedB = (importScopeMode === 'multi_bank' || bankAccountColIdx > -1 || currencyColIdx > -1)
        ? matchRowToBankAccount(rowBankText, parsedCur, allRegisteredBankAccounts, defaultBank)
        : defaultBank;

      const rowCurrency = parsedCur || matchedB?.currency || statementCurrency || 'GBP';
      const rowBankAccountId = matchedB?.id || statementBankAccountId || '';
      const rowBankCompanyId = matchedB?.companyId || statementCompanyId || '';
      const rowBankAccountRef = matchedB ? `${matchedB.bankName} - ${matchedB.accountName}` : statementAccountRef;

      // Resolve effective FX rate and GBP equivalent for this specific date and currency
      const cacheKey = `${rowCurrency}_${standardizedDate}`;
      let rowFxRate = 1.0;
      if (rowCurrency === 'GBP') {
        rowFxRate = 1.0;
      } else if (fxCalculationMode === 'fixed' && rowCurrency === statementCurrency) {
        rowFxRate = statementFxRate || FX_RATES[rowCurrency] || 1.0;
      } else {
        rowFxRate = dateRateCache[cacheKey] || (rowCurrency === statementCurrency ? statementFxRate : 0) || FX_RATES[rowCurrency] || 1.0;
      }
      const rowAmountGBP = Math.abs(amtVal) * rowFxRate;

      // Auto-detect Internal Contra Transfer (e.g. HSBC -> Wise, internal accounts)
      const allKnownBanks = companies.flatMap((c: any) => c.bankAccounts || []);
      const isContra = isInternalContraTransfer(payeeVal, refVal, allKnownBanks);

      // Auto-detect Intercompany Transfer (to another group company)
      const interco = !isContra
        ? isIntercompanyTransfer(payeeVal, refVal, statementCompanyId || companies[0]?.id || '', companies)
        : { isIntercompany: false, targetCompanyId: undefined, targetCompanyName: undefined };

      // Auto-detect recipient matching vendor name or staff member name
      let autoRecType = 'other';
      let autoRecId = '';
      let matchedStaffMember = null;
      let autoNominalCode = '';
      let autoAllocType = 'company';
      let autoAllocTarget: string | string[] = statementCompanyId || companies[0]?.id || '';
      let autoStaffIds: string[] = [];

      if (isContra) {
        // Internal Bank / Treasury Transfer (Contra) - Balance Sheet, Overheads Excluded
        autoRecType = 'other';
        autoRecId = '';
        autoNominalCode = activeNominalCodes.find(c => c.id === '1100' || c.code.toLowerCase().includes('contra') || c.code.toLowerCase().includes('bank transfer'))?.code || '1100 - Bank Transfer / Contra Account';
        autoAllocType = 'company';
        autoAllocTarget = statementCompanyId || companies[0]?.id || '';
      } else if (interco.isIntercompany) {
        // Intercompany transfer to another group entity
        autoRecType = 'company';
        autoRecId = interco.targetCompanyId || '';
        autoNominalCode = activeNominalCodes.find(c => c.id === '1200' || c.code.toLowerCase().includes('intercompany'))?.code || '1200 - Intercompany Transfer / Recharge';
        autoAllocType = 'company';
        autoAllocTarget = interco.targetCompanyId || '';
      } else {
        const cleanPayee = payeeVal.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (cleanPayee) {
          const matchedVendor = vendors.find(v => v.name.toLowerCase().replace(/[^a-z0-9]/g, '').includes(cleanPayee) || cleanPayee.includes(v.name.toLowerCase().replace(/[^a-z0-9]/g, '')));
          if (matchedVendor) {
            autoRecType = 'vendor';
            autoRecId = matchedVendor.id;
            if (matchedVendor.nominalCode) {
              autoNominalCode = matchedVendor.nominalCode;
            }
          } else {
            const matchedStaff = staff.find(s => s.fullName.toLowerCase().replace(/[^a-z0-9]/g, '').includes(cleanPayee) || cleanPayee.includes(s.fullName.toLowerCase().replace(/[^a-z0-9]/g, '')));
            if (matchedStaff) {
              autoRecType = 'staff';
              autoRecId = matchedStaff.id;
              matchedStaffMember = matchedStaff;
              autoAllocType = 'staff';
              autoAllocTarget = [matchedStaff.id];
              autoStaffIds = [matchedStaff.id];
              autoNominalCode = activeNominalCodes.find(c => c.id === '7001' || c.code.toLowerCase().includes('salary') || c.code.toLowerCase().includes('wages'))?.code || '7001 - Staff Payroll & Wages';
            }
          }
        }

        // Auto-detect matching nominal category if column had nominal
        if (!autoNominalCode && nominalVal) {
          const cleanNomVal = String(nominalVal).trim().toLowerCase();
          const matched = activeNominalCodes.find(c => {
            const codeStr = String(c.code || '').toLowerCase();
            const cId = String(c.id).toLowerCase();
            return cId === cleanNomVal || codeStr === cleanNomVal || codeStr.includes(cleanNomVal) || cleanNomVal.includes(codeStr);
          });
          if (matched) {
            autoNominalCode = matched.code;
          }
        }

        if (!matchedStaffMember) {
          const cleanPayee = payeeVal.toLowerCase().replace(/[^a-z0-9]/g, '');
          // Match payee to registered Company Name
          const matchedComp = companies.find(c => {
            const cName = c.name.toLowerCase().replace(/[^a-z0-9]/g, '');
            return cleanPayee.includes(cName) || cName.includes(cleanPayee);
          });
          if (matchedComp) {
            autoAllocType = 'company';
            autoAllocTarget = matchedComp.id;
          } else {
            // Match payee to active Department Name
            const activeDepts = Array.from(new Set(staff.map(s => s.department).filter(Boolean)));
            const matchedDept = activeDepts.find(d => {
              const dName = d.toLowerCase().replace(/[^a-z0-9]/g, '');
              return cleanPayee.includes(dName);
            });
            if (matchedDept) {
              autoAllocType = 'department';
              autoAllocTarget = [matchedDept];
            }
          }
        }
      }

      // If an Allocation Center Target column was mapped from uploaded statement file, apply it!
      const rawTargetText = allocTargetColIdx > -1 ? (row[allocTargetColIdx] || '').trim() : '';
      if (rawTargetText) {
        const resolved = resolveAllocationTarget(rawTargetText, companies, allAvailableDepts, staff);
        autoAllocType = resolved.allocationType;
        autoAllocTarget = resolved.allocationTarget;
        if (resolved.selectedStaffIds && resolved.selectedStaffIds.length > 0) {
          autoStaffIds = resolved.selectedStaffIds;
        }
      }

      const isAlreadyCaptured = isRowCapturedInLedger(
        standardizedDate,
        amtVal,
        payeeVal,
        refVal,
        rowBankAccountId,
        ledgerExpenses
      );

      return {
        id: `stmt-row-${idx}-${Date.now()}`,
        date: standardizedDate,
        plMonth: yyyymm,
        payee: payeeVal,
        reference: refVal,
        amount: amtVal,
        nominalCode: autoNominalCode || '',
        recipientType: autoRecType,
        recipientId: autoRecId,
        taxRate: 0, // default to 0% (Exempt)
        allocationType: autoAllocType,
        allocationTarget: autoAllocTarget,
        selectedStaffIds: autoStaffIds,
        linkedPlacementId: '',
        isCredit: isCredit,
        committed: isAlreadyCaptured,
        fxRate: rowFxRate,
        amountGBP: rowAmountGBP,
        isContra,
        isIntercompany: !!interco.isIntercompany,
        bankAccountId: rowBankAccountId,
        bankCompanyId: rowBankCompanyId,
        bankAccountRef: rowBankAccountRef,
        currency: rowCurrency
      };
    });

    setCategorizedRows(parsedRows);
    if (importScopeMode === 'multi_bank') {
      const updatedHeld = { ...heldStatements };
      const rowsByBank: Record<string, typeof parsedRows> = {};
      parsedRows.forEach(r => {
        const bId = r.bankAccountId || statementBankAccountId;
        if (bId) {
          if (!rowsByBank[bId]) rowsByBank[bId] = [];
          rowsByBank[bId].push(r);
        }
      });
      Object.entries(rowsByBank).forEach(([bId, bRows]) => {
        const bankObj = allRegisteredBankAccounts.find(b => b.id === bId);
        const dates = bRows.map(r => r.date).filter(Boolean).sort();
        const earliest = dates[0] || '';
        const latest = dates[dates.length - 1] || '';
        updatedHeld[bId] = {
          id: heldStatements[bId]?.id || `stmt-${bId}-${Date.now()}`,
          bankAccountId: bId,
          companyId: bankObj?.companyId || statementCompanyId || '',
          currency: bankObj?.currency || 'GBP',
          fileName: csvFile?.name || 'Consolidated Master Bank Statement',
          uploadedAt: new Date().toISOString(),
          headers: csvHeaders,
          rawRows: csvRows,
          columnMappings,
          dateFormat,
          amountMode,
          latestStatementDate: latest,
          earliestStatementDate: earliest,
          categorizedRows: bRows,
          importScopeMode: 'multi_bank'
        };
      });
      updateHeldStatements(updatedHeld);
    } else if (statementBankAccountId && heldStatements[statementBankAccountId]) {
      const updatedHeld = {
        ...heldStatements[statementBankAccountId],
        categorizedRows: parsedRows,
        columnMappings,
        amountMode
      };
      updateHeldStatements({ ...heldStatements, [statementBankAccountId]: updatedHeld });
    }
    const alreadyCapturedCount = parsedRows.filter(r => r.committed).length;
    const newPendingCount = parsedRows.filter(r => !r.committed).length;
    if (alreadyCapturedCount > 0) {
      onShowToast(`Processed ${parsedRows.length} transactions: ${alreadyCapturedCount} already in books (skipped duplicates), ${newPendingCount} new transactions ready for review!`, "info");
    } else {
      onShowToast(`Loaded ${parsedRows.length} new transactions ready for review!`, "success");
    }
    setImportStep(3);
  };

  const handleUpdateCategorizedRow = (rowId: string | null, field: string, value: any) => {
    if (!rowId) return;
    setCategorizedRows(prev => prev.map(r => {
      if (r.id === rowId) {
        return { ...r, [field]: value };
      }
      return r;
    }));
  };

  const handleToggleRowIgnored = (rowId: string) => {
    setCategorizedRows(prev => prev.map(r => {
      if (r.id === rowId) {
        return { ...r, ignored: !r.ignored };
      }
      return r;
    }));
  };

  const handleBulkIgnore = (type: 'credits' | 'intercompany' | 'contra' | 'all' | 'restore_all') => {
    let affected = 0;
    setCategorizedRows(prev => prev.map(r => {
      if (r.committed) return r;
      if (type === 'credits' && r.isCredit) { affected++; return { ...r, ignored: true }; }
      if (type === 'intercompany' && (r.isIntercompany || r.nominalCode?.includes('1200'))) { affected++; return { ...r, ignored: true }; }
      if (type === 'contra' && (r.isContra || r.nominalCode?.includes('1100'))) { affected++; return { ...r, ignored: true }; }
      if (type === 'all') { affected++; return { ...r, ignored: true }; }
      if (type === 'restore_all' && r.ignored) { affected++; return { ...r, ignored: false }; }
      return r;
    }));

    if (type === 'credits') onShowToast(`Marked ${affected} Paid In (income) rows as Ignored/On Hold.`, "info");
    else if (type === 'intercompany') onShowToast(`Marked ${affected} Intercompany transfer rows as Ignored/On Hold.`, "info");
    else if (type === 'contra') onShowToast(`Marked ${affected} internal Contra rows as Ignored/On Hold.`, "info");
    else if (type === 'restore_all') onShowToast(`Restored ${affected} rows back to active.`, "success");
  };

  const handleCommitBankImports = async (mode: 'all' | 'mapped_only' = 'all') => {
    const uncommittedActive = categorizedRows.filter(r => !r.committed && !r.ignored);
    const candidateRows = mode === 'all'
      ? uncommittedActive
      : uncommittedActive.filter(r => !!r.nominalCode);

    if (candidateRows.length === 0) {
      if (mode === 'all') {
        onShowToast("No active uncommitted transactions to push into the Expenses Log.", "warning");
      } else {
        onShowToast("Please map at least one active row with a Nominal code before committing.", "warning");
      }
      return;
    }

    try {
      const expensesToSave: any[] = [];
      const payrollRecordsToSave: any[] = [];
      const placementsToUpdate: any[] = [];

      for (const row of candidateRows) {
        const isStaff = row.allocationType === 'staff';
        const target = isStaff ? row.selectedStaffIds : row.allocationTarget;

        const expenseId = `exp-stmt-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`;
        const amt = Math.abs(row.amount);
        const cur = row.currency || statementCurrency || 'GBP';
        const rate = cur === 'GBP' ? 1.0 : (row.fxRate || statementFxRate || FX_RATES[cur] || 1.0);
        const gbpAmt = cur === 'GBP' ? amt : (row.amountGBP || (amt * rate));
        const bankAccId = row.bankAccountId || statementBankAccountId;
        const bankCompId = row.bankCompanyId || statementCompanyId || (companies[0] ? companies[0].id : '');
        const bankRef = row.bankAccountRef || statementAccountRef || 'Main Current Account';

        const expenseData = {
          id: expenseId,
          date: row.date,
          plMonth: row.plMonth,
          payee: row.payee + (row.reference ? ` [Ref: ${row.reference}]` : ''),
          nominalCode: row.nominalCode || '',
          amount: amt,
          currency: cur,
          fxRate: rate,
          amountGBP: gbpAmt,
          taxRate: row.taxRate !== undefined ? row.taxRate : 0,
          recipientType: row.recipientType || 'other',
          recipientId: row.recipientId || '',
          invoiceUrl: "#",
          allocationType: row.allocationType,
          allocationTarget: target,
          allocationMode: row.allocationMode || 'auto',
          manualAllocationShares: row.manualAllocationShares || {},
          linkedPlacementId: row.linkedPlacementId || null,
          bankCompanyId: bankCompId,
          bankAccountId: bankAccId,
          bankAccountRef: bankRef,
          linkedPayrollCellId: row.linkedPayrollCellId || null,
          reference: row.reference || '',
          description: row.reference || '',
          isContra: !!row.isContra,
          isIntercompany: !!row.isIntercompany
        };

        expensesToSave.push(expenseData);

        if (row.linkedPayrollCellId) {
          const [sid, m] = row.linkedPayrollCellId.split('_');
          const baseVal = Math.abs(row.amount);
          payrollRecordsToSave.push({
            id: `${sid}_${m}`,
            staffId: sid,
            month: m,
            isReconciled: true,
            basicSalary: baseVal,
            commission: 0,
            employerNi: 0,
            employerPension: 0,
            employeeTaxNic: 0,
            employeePension: 0,
            notes: `Linked to statement payment: ${row.payee} on ${row.date}.`,
            linkedExpenseId: expenseId
          });
        }

        if (row.linkedPlacementId) {
          const matchedPlacement = placements.find(p => p.id === row.linkedPlacementId);
          if (matchedPlacement) {
            placementsToUpdate.push({
              ...matchedPlacement,
              clientPaymentStatus: 'paid',
              clientPaidDate: row.date
            });
          }
        }
      }

      // Fast atomic batch commit of all expenses!
      await saveExpensesBatch(expensesToSave);

      // Save any associated payroll or placement records
      for (const record of payrollRecordsToSave) {
        await savePayrollRecord(record);
      }
      for (const placement of placementsToUpdate) {
        await updatePlacement(placement);
      }

      const committedIds = new Set(candidateRows.map(r => r.id));
      const updatedRows = categorizedRows.map(r => {
        if (committedIds.has(r.id)) {
          return { ...r, committed: true };
        }
        return r;
      });
      setCategorizedRows(updatedRows);
      setSelectedDeskRowIds([]);

      const mappedCount = candidateRows.filter(r => !!r.nominalCode).length;
      const unmappedCount = candidateRows.length - mappedCount;
      if (unmappedCount > 0) {
        onShowToast(`Successfully logged ${candidateRows.length} transactions (${mappedCount} categorized, ${unmappedCount} unmapped). Filter by "⚠️ Unmapped Expenses" in the Expenses tab to bulk-update!`, "success");
      } else {
        onShowToast(`Successfully imported and logged ${candidateRows.length} bank transactions.`, "success");
      }

      // Save updated categorizedRows to heldStatements in localStorage across all touched bank accounts
      const updatedHeld = { ...heldStatements };
      if (importScopeMode === 'multi_bank') {
        const rowsByBank: Record<string, typeof updatedRows> = {};
        updatedRows.forEach(r => {
          const bId = r.bankAccountId || statementBankAccountId;
          if (bId) {
            if (!rowsByBank[bId]) rowsByBank[bId] = [];
            rowsByBank[bId].push(r);
          }
        });
        Object.entries(rowsByBank).forEach(([bId, bRows]) => {
          const bankObj = allRegisteredBankAccounts.find(b => b.id === bId);
          const dates = bRows.map(r => r.date).filter(Boolean).sort();
          const earliest = dates[0] || '';
          const latest = dates[dates.length - 1] || '';
          updatedHeld[bId] = {
            ...(updatedHeld[bId] || {}),
            id: updatedHeld[bId]?.id || `stmt-${bId}-${Date.now()}`,
            bankAccountId: bId,
            companyId: bankObj?.companyId || statementCompanyId || '',
            currency: bankObj?.currency || 'GBP',
            fileName: csvFile?.name || 'Consolidated Master Bank Statement',
            uploadedAt: updatedHeld[bId]?.uploadedAt || new Date().toISOString(),
            headers: csvHeaders,
            rawRows: csvRows,
            columnMappings,
            dateFormat,
            amountMode,
            latestStatementDate: latest || updatedHeld[bId]?.latestStatementDate,
            earliestStatementDate: earliest || updatedHeld[bId]?.earliestStatementDate,
            categorizedRows: bRows,
            importScopeMode: 'multi_bank'
          };
        });
      } else if (statementBankAccountId && updatedHeld[statementBankAccountId]) {
        updatedHeld[statementBankAccountId] = {
          ...updatedHeld[statementBankAccountId],
          categorizedRows: updatedRows,
          columnMappings: columnMappings
        };
      }
      updateHeldStatements(updatedHeld);

      const activeRows = updatedRows.filter(r => !r.ignored);
      const allDone = activeRows.length > 0 && activeRows.every(r => r.committed);
      const onHoldCount = updatedRows.filter(r => r.ignored).length;
      if (allDone) {
        onShowToast(`All active transactions are committed!${onHoldCount > 0 ? ` (${onHoldCount} rows remain on hold for later)` : ''}`, "success");
      } else {
        onShowToast(`${activeRows.filter(r => r.committed).length} rows committed.${onHoldCount > 0 ? ` (${onHoldCount} rows on hold)` : ''}`, "info");
      }
    } catch (err: any) {
      onShowToast(`Error committing statement rows: ${err.message}`, "warning");
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      
      {activeViewMode === 'hub' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', animation: 'fadeIn 0.2s' }}>
          
          {/* Header */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <span style={{ fontSize: '24px' }}>🏦</span>
                <h2 style={{ fontSize: '18px', fontWeight: 700, margin: 0 }}>Bank Statements Hub & Multi-Bank Reconciliation Queue</h2>
              </div>
              <p style={{ fontSize: '12.5px', color: 'var(--text-secondary)', marginTop: '4px', margin: 0 }}>
                Upload statements for your corporate bank accounts. The system holds your files and monitors whether each transaction is captured in the ledger or awaiting processing.
              </p>
            </div>

            {hubTotals.statementsHeld > 0 && (
              <button
                type="button"
                className="btn-secondary"
                onClick={handleClearAllStatementsAndDesk}
                style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '6px 12px', fontSize: '12px', color: 'var(--danger)', borderColor: 'rgba(239, 68, 68, 0.4)', fontWeight: 600 }}
                title="Clear all held statements and reset the queue"
              >
                <Trash2 size={13} /> Clear All Held Statements ({hubTotals.statementsHeld})
              </button>
            )}
          </div>

          {/* KPI Summary Cards */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px' }}>
            <div style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '14px 16px' }}>
              <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                Configured Bank Accounts
              </div>
              <div style={{ fontSize: '22px', fontWeight: 700, marginTop: '6px', color: 'var(--text-primary)' }}>
                {hubTotals.totalAccounts}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                Across {companies.length} registered companies
              </div>
            </div>

            <div style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '14px 16px' }}>
              <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                Statements Held in Queue
              </div>
              <div style={{ fontSize: '22px', fontWeight: 700, marginTop: '6px', color: 'var(--primary)' }}>
                {hubTotals.statementsHeld} <span style={{ fontSize: '13px', fontWeight: 'normal', color: 'var(--text-muted)' }}>/ {hubTotals.totalAccounts} active</span>
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                {hubTotals.totalTransactions} total transactions staged
              </div>
            </div>

            <div style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '14px 16px' }}>
              <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                Captured in Books
              </div>
              <div style={{ fontSize: '22px', fontWeight: 700, marginTop: '6px', color: 'var(--success)' }}>
                {hubTotals.capturedTransactions} <span style={{ fontSize: '13px', fontWeight: 'normal', color: 'var(--text-muted)' }}>({hubTotals.overallPct}%)</span>
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                Reconciled into expenses ledger
              </div>
            </div>

            <div style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '14px 16px' }}>
              <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                Pending Processing
              </div>
              <div style={{ fontSize: '22px', fontWeight: 700, marginTop: '6px', color: hubTotals.pendingTransactions > 0 ? 'var(--warning)' : 'var(--text-muted)' }}>
                {hubTotals.pendingTransactions}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                {hubTotals.pendingTransactions > 0 ? 'Awaiting categorization & commit' : 'All held transactions captured!'}
              </div>
            </div>
          </div>

          {/* Filter Toolbar */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', padding: '12px', backgroundColor: 'var(--bg-secondary)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', flex: 1 }}>
              <select
                className="select-filter"
                value={hubCompanyFilter}
                onChange={(e) => setHubCompanyFilter(e.target.value)}
                style={{ padding: '6px 12px', fontSize: '12px', minWidth: '180px' }}
              >
                <option value="ALL">🏢 All Companies ({companies.length})</option>
                {companies.map((c: any) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>

              <div style={{ position: 'relative', minWidth: '220px', flex: 1, maxWidth: '360px' }}>
                <Search size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                <input
                  type="text"
                  placeholder="Filter by bank, account, or currency..."
                  className="form-input"
                  value={hubSearch}
                  onChange={(e) => setHubSearch(e.target.value)}
                  style={{ paddingLeft: '30px', paddingRight: '10px', paddingY: '6px', fontSize: '12px', width: '100%' }}
                />
              </div>
            </div>

            <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
              Showing {filteredBankAccounts.length} of {allEnrichedBankAccounts.length} bank accounts
            </div>
          </div>

          {/* Primary Bank Accounts Table */}
          <div className="table-container" style={{ overflowX: 'auto', border: '1px solid var(--border-color)', borderRadius: '8px' }}>
            <table className="entity-table" style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-secondary)', textAlign: 'left' }}>
                  <th style={{ padding: '12px 14px' }}>Bank Account & Entity</th>
                  <th style={{ padding: '12px 14px' }}>Attached Statement File</th>
                  <th style={{ padding: '12px 14px' }}>📅 Statement & Books Dates</th>
                  <th style={{ padding: '12px 14px', width: '220px' }}>Capture Status & Progress</th>
                  <th style={{ padding: '12px 14px', textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredBankAccounts.map((b: any) => {
                  const hasHeld = !!b.heldStatement;
                  return (
                    <tr key={b.bankId} style={{ borderBottom: '1px solid var(--border-color)', backgroundColor: hasHeld ? 'rgba(99, 102, 241, 0.02)' : 'transparent' }}>
                      
                      {/* Bank Account & Entity */}
                      <td style={{ padding: '12px 14px' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                          <div style={{ fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span>🏦</span> {b.bankName} - {b.accountName}
                            <span style={{ padding: '1px 6px', borderRadius: '4px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', fontSize: '10px', fontWeight: 800, color: 'var(--primary)' }}>
                              {b.currency}
                            </span>
                          </div>
                          <div style={{ fontSize: '11px', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span>🏢 {b.companyName}</span>
                            {b.accountNumber && (
                              <span style={{ color: 'var(--text-muted)' }}>&bull; Acc: {b.accountNumber}</span>
                            )}
                            {b.sortCode && (
                              <span style={{ color: 'var(--text-muted)' }}>&bull; Sort: {b.sortCode}</span>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Attached Statement File */}
                      <td style={{ padding: '12px 14px' }}>
                        {hasHeld ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                            <div style={{ fontWeight: 600, color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <FileText size={13} /> {b.heldStatement.fileName}
                            </div>
                            <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                              <strong>{b.totalTransactions}</strong> total transactions staged
                            </div>
                            <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                              Uploaded {new Date(b.heldStatement.uploadedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                            </div>
                          </div>
                        ) : (
                          <span style={{ color: 'var(--text-muted)', fontSize: '11.5px', fontStyle: 'italic' }}>
                            ⚪ No statement uploaded
                          </span>
                        )}
                      </td>

                      {/* Dates & Books Coverage Tracker (User Priority!) */}
                      <td style={{ padding: '12px 14px' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          <div style={{ fontSize: '11.5px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                            <span style={{ color: 'var(--text-muted)' }}>Latest Statement Txn:</span>
                            <strong style={{ color: b.latestStatementDate ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                              {formatDisplayDate(b.latestStatementDate)}
                            </strong>
                          </div>
                          <div style={{ fontSize: '11.5px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                            <span style={{ color: 'var(--text-muted)' }}>Books Captured Up To:</span>
                            <strong style={{ color: b.latestLedgerDate ? 'var(--success)' : 'var(--text-muted)' }}>
                              {formatDisplayDate(b.latestLedgerDate)}
                            </strong>
                          </div>

                          {/* Gap Guidance */}
                          {hasHeld && (
                            <div style={{ marginTop: '2px' }}>
                              {b.status === 'fully_captured' ? (
                                <span style={{ fontSize: '10.5px', color: 'var(--success)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
                                  ✅ All transactions captured in ledger!
                                </span>
                              ) : b.pendingTransactions > 0 ? (
                                <span style={{ fontSize: '10.5px', color: 'var(--warning)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
                                  ⚠️ {b.pendingTransactions} pending to process
                                </span>
                              ) : null}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Capture Status & Progress */}
                      <td style={{ padding: '12px 14px' }}>
                        {hasHeld ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11px' }}>
                              <span style={{ fontWeight: 600 }}>
                                {b.capturedTransactions} / {b.totalTransactions} Captured
                              </span>
                              <span style={{ fontWeight: 700, color: b.status === 'fully_captured' ? 'var(--success)' : b.status === 'partially_captured' ? 'var(--warning)' : 'var(--text-muted)' }}>
                                {b.capturePct}%
                              </span>
                            </div>
                            <div style={{ width: '100%', height: '6px', backgroundColor: 'var(--border-color)', borderRadius: '3px', overflow: 'hidden' }}>
                              <div 
                                style={{ 
                                  width: `${b.capturePct}%`, 
                                  height: '100%', 
                                  backgroundColor: b.status === 'fully_captured' ? 'var(--success)' : b.status === 'partially_captured' ? 'var(--warning)' : 'var(--text-muted)',
                                  transition: 'width 0.3s ease'
                                }} 
                              />
                            </div>
                            <div>
                              {b.status === 'fully_captured' && (
                                <span style={{ fontSize: '10px', padding: '1px 6px', borderRadius: '4px', backgroundColor: 'rgba(34, 197, 94, 0.12)', color: 'var(--success)', fontWeight: 700 }}>
                                  🟢 Reconciled & Captured
                                </span>
                              )}
                              {b.status === 'partially_captured' && (
                                <span style={{ fontSize: '10px', padding: '1px 6px', borderRadius: '4px', backgroundColor: 'rgba(234, 179, 8, 0.12)', color: 'var(--warning)', fontWeight: 700 }}>
                                  🟡 In Progress ({b.pendingTransactions} pending)
                                </span>
                              )}
                              {b.status === 'unprocessed' && (
                                <span style={{ fontSize: '10px', padding: '1px 6px', borderRadius: '4px', backgroundColor: 'rgba(249, 115, 22, 0.12)', color: 'var(--warning)', fontWeight: 700 }}>
                                  🟠 Unprocessed ({b.totalTransactions} waiting)
                                </span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <span style={{ fontSize: '11px', color: 'var(--text-muted)', padding: '2px 8px', borderRadius: '4px', backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)' }}>
                            ⚪ Awaiting Statement
                          </span>
                        )}
                      </td>

                      {/* Actions */}
                      <td style={{ padding: '12px 14px', textAlign: 'right' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '8px' }}>
                          <input
                            type="file"
                            multiple
                            ref={(el) => (fileInputRefs.current[b.bankId] = el)}
                            style={{ display: 'none' }}
                            accept=".pdf, .csv, .xlsx, .xls, application/pdf, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.ms-excel"
                            onChange={(e) => handleBankFileChange(e, b)}
                          />

                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ fontSize: '11.5px', padding: '6px 12px', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: '4px' }}
                            onClick={() => handleTriggerUploadForBank(b.bankId)}
                            title={hasHeld ? 'Upload a new statement file to replace the current one' : 'Choose and upload statement for this bank account'}
                          >
                            <UploadCloud size={13} /> {hasHeld ? 'Replace File' : 'Choose Statement'}
                          </button>

                          {hasHeld && (
                            <>
                              <button
                                type="button"
                                className="btn-primary"
                                style={{ fontSize: '11.5px', padding: '6px 12px', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: '4px' }}
                                onClick={() => handleOpenDeskForBank(b)}
                                title="Open the categorization desk for this bank statement"
                              >
                                ⚡ Open Desk
                              </button>

                              <button
                                type="button"
                                className="btn-secondary"
                                style={{ fontSize: '11px', padding: '6px 8px', color: 'var(--danger)', borderColor: 'rgba(239, 68, 68, 0.3)' }}
                                onClick={() => handleClearStatementForBank(b.bankId)}
                                title="Remove this held statement from queue"
                              >
                                <Trash2 size={12} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}

                {filteredBankAccounts.length === 0 && (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', padding: '36px', color: 'var(--text-muted)' }}>
                      No bank accounts found matching your filter. Please configure bank accounts in Company Settings!
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* General Standalone Dropzone */}
          <div style={{ marginTop: '10px' }}>
            <div 
              className="upload-zone"
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleCSVDrop}
              onClick={() => {
                const picker = document.getElementById('general-statement-file-picker');
                if (picker) picker.click();
              }}
              style={{ padding: '24px', borderStyle: 'dashed', borderRadius: '8px', cursor: 'pointer', textAlign: 'center' }}
            >
              <input 
                type="file" 
                multiple
                id="general-statement-file-picker" 
                accept=".pdf, .csv, .xlsx, .xls, application/pdf, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.ms-excel" 
                style={{ display: 'none' }}
                onChange={handleCSVSelect}
              />
              <UploadCloud size={24} style={{ color: 'var(--primary)', marginBottom: '6px' }} />
              <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)' }}>
                Drag & Drop or Browse Standalone Statement (PDF, CSV or Excel)
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '3px' }}>
                You can also drop any PDF, Excel, or CSV statement here to manually map and assign it to any company bank account.
              </div>
            </div>
          </div>
        </div>
      )}

      {(activeViewMode === 'mapping' || (importStep === 2 && activeViewMode !== 'hub')) && (
        <div className="detail-section" style={{ animation: 'fadeIn 0.2s' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <button 
              type="button" 
              className="btn-secondary" 
              onClick={handleBackToHub} 
              style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', padding: '6px 14px' }}
            >
              <ArrowLeft size={14} /> Back to Bank Statements Hub
            </button>
            <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
              Bank: <strong>{statementAccountRef}</strong> ({statementCurrency})
            </span>
          </div>

          <div className="section-title">
            <Grid size={16} /> Target Bank Account, Currency & Header Mapping
          </div>
          <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '16px' }}>
            File: <strong>{csvFile?.name}</strong>. Configure your target account, currency, and map the statement columns below:
          </p>

          {/* Import Scope Mode Selector: Single Bank Statement vs Multi-Bank Master File */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 16px',
            backgroundColor: importScopeMode === 'multi_bank' ? 'rgba(99, 102, 241, 0.08)' : 'var(--bg-secondary)',
            border: `1.5px solid ${importScopeMode === 'multi_bank' ? 'var(--primary)' : 'var(--border-color)'}`,
            borderRadius: 'var(--radius-md)',
            marginBottom: '18px',
            flexWrap: 'wrap',
            gap: '12px'
          }}>
            <div>
              <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span>📁 File Import Scope:</span>
                <span style={{ color: importScopeMode === 'multi_bank' ? 'var(--primary)' : 'var(--text-secondary)' }}>
                  {importScopeMode === 'multi_bank' ? '🌐 Multi-Bank Master File (Consolidated)' : '🏦 Single Bank Statement'}
                </span>
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                {importScopeMode === 'multi_bank'
                  ? 'Your file contains transactions from multiple bank accounts/currencies (e.g. HSBC, Wise EUR, Wise ZAR). Rows will route to their specific bank account and native currency.'
                  : 'Your file belongs to one dedicated bank account and single currency.'}
              </div>
            </div>

            <div style={{ display: 'inline-flex', padding: '3px', backgroundColor: 'var(--bg-card)', borderRadius: '6px', border: '1px solid var(--border-color)', gap: '4px' }}>
              <button
                type="button"
                onClick={() => setImportScopeMode('single')}
                style={{
                  border: 'none',
                  borderRadius: '4px',
                  padding: '5px 12px',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  backgroundColor: importScopeMode === 'single' ? 'var(--primary)' : 'transparent',
                  color: importScopeMode === 'single' ? '#ffffff' : 'var(--text-secondary)',
                  transition: 'all 0.15s ease'
                }}
              >
                Single Bank Account
              </button>
              <button
                type="button"
                onClick={() => setImportScopeMode('multi_bank')}
                style={{
                  border: 'none',
                  borderRadius: '4px',
                  padding: '5px 12px',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  backgroundColor: importScopeMode === 'multi_bank' ? 'var(--primary)' : 'transparent',
                  color: importScopeMode === 'multi_bank' ? '#ffffff' : 'var(--text-secondary)',
                  transition: 'all 0.15s ease'
                }}
              >
                🌐 Multi-Bank Master File
              </button>
            </div>
          </div>

          {/* 1. Target Bank Account & Statement Currency Setup Card */}
          <div 
            style={{ 
              backgroundColor: 'var(--bg-secondary)', 
              border: '2px solid var(--primary)', 
              borderRadius: 'var(--radius-md)', 
              padding: '18px', 
              marginBottom: '22px', 
              display: 'flex', 
              flexDirection: 'column', 
              gap: '14px',
              boxShadow: '0 4px 12px rgba(99, 102, 241, 0.08)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--border-color)', paddingBottom: '10px' }}>
              <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span>🏦</span> {importScopeMode === 'multi_bank' ? '1. Default / Fallback Bank Account & Baseline Currency' : '1. Target Bank Account & Statement Currency'}
              </div>
              <span style={{ fontSize: '11px', color: 'var(--text-secondary)', padding: '3px 8px', borderRadius: '4px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)' }}>
                File: <strong>{csvFile?.name}</strong>
              </span>
            </div>

            {importScopeMode === 'multi_bank' && (
              <div style={{ padding: '8px 12px', backgroundColor: 'rgba(99, 102, 241, 0.08)', borderRadius: '6px', fontSize: '11.5px', color: 'var(--primary)' }}>
                🌐 <strong>Consolidated Master File Active:</strong> Each transaction row will automatically route to its respective bank account and native currency (via the Bank Account/Currency columns mapped in Section 2). Any rows without an explicit bank match will fallback to the account selected here.
              </div>
            )}

            <div className="form-group-row">
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>Select Company *</label>
                <select
                  className="select-filter"
                  value={statementCompanyId || (companies[0] ? companies[0].id : '')}
                  onChange={(e) => {
                    const compId = e.target.value;
                    setStatementCompanyId(compId);
                    const comp = companies.find(c => c.id === compId);
                    const banks = comp?.bankAccounts || [];
                    if (banks.length > 0) {
                      setStatementBankAccountId(banks[0].id);
                      setStatementAccountRef(`${banks[0].bankName} - ${banks[0].accountName}`);
                      const cur = banks[0].currency || 'GBP';
                      setStatementCurrency(cur);
                      setStatementFxRate(FX_RATES[cur] || (cur === 'AED' ? 0.21 : 1.0));
                    } else {
                      setStatementBankAccountId('');
                      setStatementAccountRef('');
                      setStatementCurrency('GBP');
                      setStatementFxRate(1.0);
                    }
                  }}
                  style={{ width: '100%', padding: '8px' }}
                  required
                >
                  {companies.map(c => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>Select Bank Account *</label>
                {(() => {
                  const activeCompId = statementCompanyId || (companies[0] ? companies[0].id : '');
                  const activeComp = companies.find(c => c.id === activeCompId);
                  const activeCompBanks = activeComp?.bankAccounts || [];

                  return (
                    <>
                      <select
                        className="select-filter"
                        value={statementBankAccountId}
                        onChange={(e) => {
                          const bId = e.target.value;
                          setStatementBankAccountId(bId);
                          const acc = activeCompBanks.find(b => b.id === bId);
                          if (acc) {
                            setStatementAccountRef(`${acc.bankName} - ${acc.accountName}`);
                            const cur = acc.currency || 'GBP';
                            setStatementCurrency(cur);
                            setStatementFxRate(FX_RATES[cur] || (cur === 'AED' ? 0.21 : 1.0));
                          } else {
                            setStatementAccountRef('');
                            setStatementCurrency('GBP');
                            setStatementFxRate(1.0);
                          }
                        }}
                        style={{ width: '100%', padding: '8px' }}
                        required
                      >
                        <option value="">-- Select Bank Account --</option>
                        {activeCompBanks.map(acc => (
                          <option key={acc.id} value={acc.id}>
                            {acc.bankName} - {acc.accountName} ({acc.currency})
                          </option>
                        ))}
                      </select>
                      {activeCompBanks.length === 0 && (
                        <span style={{ fontSize: '11px', color: 'var(--danger)', marginTop: '4px', display: 'block' }}>
                          ⚠️ No bank accounts configured for this company. Please add one under the Companies tab first!
                        </span>
                      )}
                    </>
                  );
                })()}
              </div>
            </div>

            {/* Statement Currency and Historical Conversion Rate Configuration */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px', padding: '14px', backgroundColor: 'var(--bg-card)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label" style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                  Statement Currency *
                </label>
                <select
                  className="select-filter"
                  value={statementCurrency}
                  onChange={(e) => {
                    const cur = e.target.value;
                    setStatementCurrency(cur);
                    setStatementFxRate(FX_RATES[cur] || (cur === 'AED' ? 0.21 : 1.0));
                  }}
                  style={{ width: '100%', padding: '8px', fontWeight: 700, borderColor: statementCurrency !== 'GBP' ? 'var(--primary)' : undefined }}
                >
                  <option value="GBP">GBP (£) - British Pound</option>
                  <option value="AED">AED (AED) - UAE Dirham</option>
                  <option value="USD">USD ($) - US Dollar</option>
                  <option value="EUR">EUR (€) - Euro</option>
                  <option value="INR">INR (₹) - Indian Rupee</option>
                  <option value="ZAR">ZAR (R) - South African Rand</option>
                </select>
                <span style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px', display: 'block' }}>
                  Transactions will be categorized & stored natively in <strong>{statementCurrency}</strong>.
                </span>
              </div>

              {statementCurrency !== 'GBP' && (
                <div className="form-group" style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <label className="form-label" style={{ fontWeight: 700, margin: 0 }}>
                    Conversion Rate Calculation Method *
                  </label>
                  
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', cursor: 'pointer', fontSize: '12px', fontWeight: 600, color: fxCalculationMode === 'date' ? 'var(--primary)' : 'var(--text-primary)', margin: 0 }}>
                      <input
                        type="radio"
                        name="fx-calc-mode"
                        checked={fxCalculationMode === 'date'}
                        onChange={() => setFxCalculationMode('date')}
                        style={{ accentColor: 'var(--primary)', marginTop: '2px' }}
                      />
                      <div>
                        <span>📅 Daily Rate by Transaction Date (Automatic Historical Rate)</span>
                        <div style={{ fontSize: '10.5px', color: 'var(--text-secondary)', fontWeight: 'normal', marginTop: '1px' }}>
                          Each transaction automatically retrieves the exact market/ECB exchange rate for its specific booking date.
                        </div>
                      </div>
                    </label>

                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', cursor: 'pointer', fontSize: '12px', fontWeight: 600, color: fxCalculationMode === 'fixed' ? 'var(--primary)' : 'var(--text-primary)', margin: 0 }}>
                      <input
                        type="radio"
                        name="fx-calc-mode"
                        checked={fxCalculationMode === 'fixed'}
                        onChange={() => setFxCalculationMode('fixed')}
                        style={{ accentColor: 'var(--primary)', marginTop: '2px' }}
                      />
                      <div>
                        <span>🔒 Fixed Rate Across Entire Statement</span>
                        <div style={{ fontSize: '10.5px', color: 'var(--text-secondary)', fontWeight: 'normal', marginTop: '1px' }}>
                          Applies one single constant exchange rate to all rows in this file.
                        </div>
                      </div>
                    </label>
                  </div>

                  {fxCalculationMode === 'fixed' ? (
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '4px' }}>
                      <input
                        type="number"
                        step="0.0001"
                        className="form-input"
                        value={statementFxRate}
                        onChange={(e) => setStatementFxRate(parseFloat(e.target.value) || 0)}
                        style={{ flex: 1, padding: '8px', fontWeight: 700 }}
                        placeholder="e.g. 0.2120"
                      />
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ padding: '8px 12px', fontSize: '11px', whiteSpace: 'nowrap' }}
                        title="Reset to current market live rate"
                        onClick={() => setStatementFxRate(FX_RATES[statementCurrency] || (statementCurrency === 'AED' ? 0.21 : 1.0))}
                      >
                        ↺ Default
                      </button>
                    </div>
                  ) : (
                    <div style={{ padding: '8px 12px', backgroundColor: 'rgba(99, 102, 241, 0.08)', borderRadius: '6px', fontSize: '11px', color: 'var(--primary)', marginTop: '2px' }}>
                      ⚡ <strong>Date-Specific Conversion Enabled:</strong> Each transaction date will look up and lock in the historical exchange rate on that day (Baseline reference today: 1 {statementCurrency} ≈ £{(FX_RATES[statementCurrency] || (statementCurrency === 'AED' ? 0.21 : 1.0)).toFixed(4)} GBP).
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
            <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span>📊</span> 2. Map Statement Column Headers
            </div>

            {/* Amount Layout Mode Switcher */}
            <div style={{ display: 'inline-flex', padding: '3px', backgroundColor: 'var(--bg-card)', borderRadius: '6px', border: '1px solid var(--border-color)', gap: '4px' }}>
              <button
                type="button"
                onClick={() => setAmountMode('single')}
                style={{
                  border: 'none',
                  borderRadius: '4px',
                  padding: '5px 12px',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  backgroundColor: amountMode === 'single' ? 'var(--primary)' : 'transparent',
                  color: amountMode === 'single' ? '#ffffff' : 'var(--text-secondary)',
                  transition: 'all 0.15s ease'
                }}
              >
                Single Amount Column (Combined +/- or CR/DR)
              </button>
              <button
                type="button"
                onClick={() => setAmountMode('split')}
                style={{
                  border: 'none',
                  borderRadius: '4px',
                  padding: '5px 12px',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  backgroundColor: amountMode === 'split' ? 'var(--primary)' : 'transparent',
                  color: amountMode === 'split' ? '#ffffff' : 'var(--text-secondary)',
                  transition: 'all 0.15s ease'
                }}
              >
                Two Columns (Paid Out & Paid In)
              </button>
            </div>
          </div>

          <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginBottom: '14px' }}>
            {amountMode === 'single' ? (
              <span>ℹ️ <strong>Single Amount Column:</strong> Suitable for statements with a single transaction amount column (supporting negative signs, parentheses <code>(100.00)</code>, or <code>CR/DR</code> notation).</span>
            ) : (
              <span>ℹ️ <strong>Two Columns Mode:</strong> Suitable for bank statements with distinct <strong>Paid Out (Money Out/Debits)</strong> and <strong>Paid In (Money In/Credits)</strong> columns (e.g. HSBC, Barclays, Lloyds).</span>
            )}
          </div>

          <div className="form-group-row">
            {(amountMode === 'single' ? [
              { key: 'date', label: 'Transaction Date *', required: true },
              { key: 'payee', label: 'Payee / Description *', required: true },
              { key: 'amount', label: 'Value Amount (Combined +/-) *', required: true },
              { key: 'reference', label: 'Reference / Memo (Optional)', required: false },
              { key: 'nominal', label: 'Nominal Code (Optional)', required: false },
              ...(importScopeMode === 'multi_bank' ? [
                { key: 'bankAccount', label: 'Bank Account Column (Optional)', required: false },
                { key: 'currency', label: 'Currency Column (Optional)', required: false }
              ] : [])
            ] : [
              { key: 'date', label: 'Transaction Date *', required: true },
              { key: 'payee', label: 'Payee / Description *', required: true },
              { key: 'debit', label: 'Paid Out / Debit Column *', required: true },
              { key: 'credit', label: 'Paid In / Credit Column *', required: true },
              { key: 'reference', label: 'Reference / Memo (Optional)', required: false },
              { key: 'nominal', label: 'Nominal Code (Optional)', required: false },
              { key: 'allocationTarget', label: 'Allocation Center Target (Optional)', required: false },
              ...(importScopeMode === 'multi_bank' ? [
                { key: 'bankAccount', label: 'Bank Account Column (Optional)', required: false },
                { key: 'currency', label: 'Currency Column (Optional)', required: false }
              ] : [])
            ]).map(item => {
              const isUnmapped = !columnMappings[item.key];
              const isRequired = item.required;
              return (
                <div key={item.key} className="form-group" style={{ position: 'relative' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <label className="form-label" style={{ margin: 0, fontWeight: 600 }}>{item.label}</label>
                    <span style={{ 
                      fontSize: '10px', 
                      fontWeight: 700, 
                      padding: '2px 6px',
                      borderRadius: '4px',
                      backgroundColor: isUnmapped 
                        ? (isRequired ? 'rgba(239, 68, 68, 0.1)' : 'rgba(245, 158, 11, 0.1)') 
                        : 'rgba(34, 197, 94, 0.1)',
                      color: isUnmapped 
                        ? (isRequired ? 'var(--danger)' : 'var(--warning)') 
                        : 'var(--success)',
                      transition: 'all 0.2s'
                    }}>
                      {isUnmapped ? (isRequired ? 'Required Unmapped' : 'Unmapped') : 'Mapped'}
                    </span>
                  </div>
                  <select
                    className="select-filter"
                    value={columnMappings[item.key] || ''}
                    onChange={(e) => setColumnMappings(prev => ({ ...prev, [item.key]: e.target.value }))}
                    style={{ 
                      width: '100%', 
                      padding: '8px', 
                      border: isUnmapped 
                        ? (isRequired 
                            ? '2px solid rgba(239, 68, 68, 0.65)' 
                            : '1px dashed var(--warning)') 
                        : '1.5px solid var(--success)',
                      backgroundColor: isUnmapped 
                        ? (isRequired ? 'rgba(239, 68, 68, 0.02)' : 'transparent')
                        : 'rgba(34, 197, 94, 0.01)',
                      borderRadius: 'var(--radius-sm)',
                      outline: 'none',
                      transition: 'all 0.2s'
                    }}
                  >
                    <option value="">-- Choose Column --</option>
                    {csvHeaders.map(header => (
                      <option key={header} value={header}>{header}</option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>

          {/* Date Format Parser Selection */}
          <div style={{ 
            marginTop: '16px', 
            backgroundColor: 'rgba(99, 102, 241, 0.03)', 
            padding: '12px', 
            borderRadius: '6px', 
            border: '1px solid rgba(99, 102, 241, 0.15)', 
            display: 'flex', 
            flexDirection: 'column', 
            gap: '8px' 
          }}>
            <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span>📅</span> Date Parsing Format Configuration
            </div>
            <p style={{ fontSize: '11px', color: 'var(--text-secondary)', margin: 0 }}>
              If your bank statement represents dates with months first (e.g. US style <code>MM/DD/YYYY</code>), change this to US. UK is standard <code>DD/MM/YYYY</code>.
            </p>
            <div style={{ display: 'flex', gap: '16px', alignItems: 'center', marginTop: '4px' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)', margin: 0 }}>
                <input 
                  type="radio" 
                  name="import-date-format" 
                  value="UK"
                  checked={dateFormat === 'UK'} 
                  onChange={() => setDateFormat('UK')} 
                  style={{ accentColor: 'var(--primary)', cursor: 'pointer' }}
                />
                UK Format (DD/MM/YYYY)
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)', margin: 0 }}>
                <input 
                  type="radio" 
                  name="import-date-format" 
                  value="US"
                  checked={dateFormat === 'US'} 
                  onChange={() => setDateFormat('US')} 
                  style={{ accentColor: 'var(--primary)', cursor: 'pointer' }}
                />
                US Format (MM/DD/YYYY)
              </label>
            </div>
          </div>

          {/* Saved Preset Profiles */}
          <div style={{ marginTop: '16px', backgroundColor: 'var(--bg-secondary)', padding: '12px', borderRadius: '6px', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--accent)' }}>💾 Save or Load Mapping Preset Profile</div>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <select 
                className="select-filter"
                style={{ flex: 1, padding: '6px' }}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val && savedProfiles[val]) {
                    setColumnMappings(savedProfiles[val]);
                    onShowToast(`Loaded mapping preset profile: ${val}`, "info");
                  }
                }}
              >
                <option value="">-- Load Saved Preset Profile --</option>
                {Object.keys(savedProfiles).map(name => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
              <input 
                type="text"
                placeholder="New preset profile name"
                className="form-input"
                value={newProfileName}
                onChange={(e) => setNewProfileName(e.target.value)}
                style={{ width: '160px', padding: '6px' }}
              />
              <button 
                type="button" 
                className="btn-primary" 
                style={{ padding: '6px 12px', fontSize: '11px' }}
                onClick={() => {
                  if (!newProfileName.trim()) {
                    onShowToast("Please enter a name for the preset profile.", "warning");
                    return;
                  }
                  const updated = { ...savedProfiles, [newProfileName.trim()]: columnMappings };
                  setSavedProfiles(updated);
                  localStorage.setItem('bm-expenses-import-profiles', JSON.stringify(updated));
                  onShowToast(`Saved mapping preset profile "${newProfileName.trim()}"!`, "success");
                  setNewProfileName('');
                }}
              >
                Save Preset
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '12px', marginTop: '20px' }}>
            <button 
              type="button" 
              className="btn-primary" 
              onClick={handleApplyBankMappings}
              disabled={isResolvingFx}
              style={{ minWidth: '200px' }}
            >
              {isResolvingFx ? '⏳ Calculating Date Rates...' : 'Validate & Parse Rows'}
            </button>
            <button type="button" className="btn-secondary" onClick={handleBackToHub}>
              ← Back to Hub
            </button>
          </div>
        </div>
      )}

      {(activeViewMode === 'desk' || (importStep === 3 && activeViewMode !== 'hub')) && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', animation: 'fadeIn 0.2s' }}>
          
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: 'var(--bg-secondary)', padding: '10px 16px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
            <button 
              type="button" 
              className="btn-secondary" 
              onClick={handleBackToHub} 
              style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', padding: '6px 14px' }}
            >
              <ArrowLeft size={14} /> Back to Bank Statements Hub
            </button>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                Target Account: <strong style={{ color: 'var(--text-primary)' }}>{statementAccountRef}</strong>
              </span>
              <span style={{ padding: '2px 8px', borderRadius: '4px', backgroundColor: 'rgba(99, 102, 241, 0.12)', color: 'var(--primary)', fontWeight: 700, fontSize: '11.5px' }}>
                {statementCurrency}
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
            <div>
              <h3 style={{ fontSize: '15px', fontWeight: 700, margin: 0 }}>Row-by-Row Categorization Desk</h3>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                Review, sort, and categorize your transactions before committing them to the ledger.
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <button 
                type="button" 
                className="btn-secondary"
                onClick={() => {
                  const allKnownBanks = companies.flatMap((c: any) => c.bankAccounts || []);
                  let mappedCount = 0;
                  setCategorizedRows(prev => prev.map(r => {
                    if (r.committed || r.nominalCode || r.ignored) return r;
                    const isContra = isInternalContraTransfer(r.payee, r.reference, allKnownBanks);
                    if (isContra) {
                      mappedCount++;
                      return {
                        ...r,
                        isContra: true,
                        nominalCode: activeNominalCodes.find(c => c.id === '1100' || c.code.toLowerCase().includes('contra'))?.code || '1100 - Bank Transfer / Contra Account',
                        recipientType: 'other',
                        recipientId: ''
                      };
                    }
                    const interco = isIntercompanyTransfer(r.payee, r.reference, statementCompanyId || companies[0]?.id || '', companies);
                    if (interco.isIntercompany) {
                      mappedCount++;
                      return {
                        ...r,
                        isIntercompany: true,
                        nominalCode: activeNominalCodes.find(c => c.id === '1200' || c.code.toLowerCase().includes('intercompany'))?.code || '1200 - Intercompany Transfer / Recharge',
                        recipientType: 'company',
                        recipientId: interco.targetCompanyId || '',
                        allocationType: 'company',
                        allocationTarget: interco.targetCompanyId || ''
                      };
                    }
                    return r;
                  }));
                  if (mappedCount > 0) {
                    onShowToast(`⚡ Auto-mapped ${mappedCount} internal transfers!`, "success");
                  } else {
                    onShowToast("No unmapped contra or intercompany transactions detected.", "info");
                  }
                }}
                style={{ fontSize: '11px', padding: '6px 12px' }}
                title="Automatically detect internal account contra transfers and intercompany recharges"
              >
                ⚡ Auto-Map All
              </button>

              {/* Bulk Omit / Ignore Shortcuts */}
              <button
                type="button"
                className="btn-secondary"
                onClick={() => handleBulkIgnore('credits')}
                style={{ fontSize: '11px', padding: '6px 10px', display: 'flex', alignItems: 'center', gap: '4px' }}
                title="Omit / Put all Paid In (income) rows on hold so you don't categorize them now"
              >
                <Ban size={12} /> Ignore Income
              </button>

              <button
                type="button"
                className="btn-secondary"
                onClick={() => handleBulkIgnore('intercompany')}
                style={{ fontSize: '11px', padding: '6px 10px', display: 'flex', alignItems: 'center', gap: '4px' }}
                title="Omit / Put all Intercompany transfers on hold so you don't categorize them now"
              >
                <Ban size={12} /> Ignore Intercompany
              </button>

              {deskCounts.ignored > 0 && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => handleBulkIgnore('restore_all')}
                  style={{ fontSize: '11px', padding: '6px 10px', color: 'var(--primary)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}
                  title="Restore all ignored rows back to active"
                >
                  <Eye size={12} /> Restore All ({deskCounts.ignored})
                </button>
              )}

              <button 
                type="button"
                className="btn-primary" 
                onClick={() => handleCommitBankImports('all')}
                disabled={deskCounts.uncommittedActive === 0}
                style={{ padding: '6px 14px', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}
                title="Push all active statement transactions directly into the Expenses Log (both mapped and unmapped)"
              >
                <CheckCircle2 size={13} />
                Push All to Expenses Log ({deskCounts.uncommittedActive} rows{deskCounts.uncommittedUnmapped > 0 ? ` • ${deskCounts.uncommittedUnmapped} unmapped` : ''})
              </button>

              {deskCounts.uncommittedMapped > 0 && deskCounts.uncommittedUnmapped > 0 && (
                <button 
                  type="button"
                  className="btn-secondary" 
                  onClick={() => handleCommitBankImports('mapped_only')}
                  style={{ padding: '6px 12px', fontSize: '11.5px', color: 'var(--text-secondary)' }}
                  title="Commit only the rows that currently have nominal categories assigned"
                >
                  Commit Mapped Only ({deskCounts.uncommittedMapped})
                </button>
              )}

              <button
                type="button"
                className="btn-secondary"
                onClick={handleClearAllStatementsAndDesk}
                style={{ fontSize: '11px', padding: '6px 10px', color: 'var(--danger)', borderColor: 'rgba(239, 68, 68, 0.4)', display: 'flex', alignItems: 'center', gap: '4px' }}
                title="Clear all uploaded statement rows from the desk and reset"
              >
                <Trash2 size={12} /> Clear Desk
              </button>
            </div>
          </div>

          <div 
            style={{ 
              display: 'flex', 
              alignItems: 'center', 
              gap: '8px', 
              backgroundColor: 'var(--bg-secondary)', 
              border: '1px solid var(--border-color)', 
              borderRadius: '6px', 
              padding: '8px 12px', 
              fontSize: '12px',
              color: 'var(--text-secondary)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', width: '100%' }}>
              <span>🏦 <strong>Target Account:</strong> {companies.find(c => c.id === (statementCompanyId || (companies[0] ? companies[0].id : '')))?.name || 'Company'} — <em>{statementAccountRef}</em></span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', backgroundColor: 'var(--bg-card)', padding: '4px 10px', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-primary)' }}>💱 Currency:</span>
                <select
                  value={statementCurrency}
                  onChange={(e) => {
                    const cur = e.target.value;
                    setStatementCurrency(cur);
                    setStatementFxRate(FX_RATES[cur] || (cur === 'AED' ? 0.21 : 1.0));
                  }}
                  style={{ padding: '3px 8px', fontSize: '11.5px', fontWeight: 700, borderRadius: '4px', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-secondary)', color: 'var(--text-primary)' }}
                >
                  <option value="GBP">GBP (£)</option>
                  <option value="AED">AED (AED)</option>
                  <option value="USD">USD ($)</option>
                  <option value="EUR">EUR (€)</option>
                  <option value="INR">INR (₹)</option>
                  <option value="ZAR">ZAR (R)</option>
                </select>

                {statementCurrency !== 'GBP' && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {fxCalculationMode === 'date' ? (
                      <span style={{ fontSize: '11px', color: 'var(--primary)', fontWeight: 600, padding: '2px 6px', borderRadius: '4px', backgroundColor: 'rgba(99, 102, 241, 0.1)' }}>
                        📅 Converted per transaction date
                      </span>
                    ) : (
                      <>
                        <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>FX:</span>
                        <input
                          type="number"
                          step="0.0001"
                          value={statementFxRate}
                          onChange={(e) => setStatementFxRate(parseFloat(e.target.value) || 0)}
                          style={{ width: '75px', padding: '3px 6px', fontSize: '11.5px', fontWeight: 700, borderRadius: '4px', border: '1px solid var(--border-color)', textAlign: 'right' }}
                          title={`Exchange Rate: 1 ${statementCurrency} = £${statementFxRate}`}
                        />
                        <button
                          type="button"
                          style={{ border: 'none', background: 'none', color: 'var(--primary)', cursor: 'pointer', fontSize: '11px', fontWeight: 600, padding: 0 }}
                          title="Reset to default rate"
                          onClick={() => setStatementFxRate(FX_RATES[statementCurrency] || (statementCurrency === 'AED' ? 0.21 : 1.0))}
                        >
                          ↺
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Interactive Filter Toolbar */}
          <div style={{ 
            display: 'flex', 
            alignItems: 'center', 
            justifyContent: 'space-between', 
            flexWrap: 'wrap', 
            gap: '12px',
            backgroundColor: 'var(--bg-card)', 
            padding: '10px 14px', 
            borderRadius: '8px', 
            border: '1px solid var(--border-color)' 
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--text-secondary)' }}>Show:</span>
              <button
                type="button"
                onClick={() => { setDeskStatusFilter('active'); setDeskTypeFilter('all'); }}
                style={{
                  border: 'none',
                  borderRadius: '6px',
                  padding: '4px 10px',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  backgroundColor: deskStatusFilter === 'active' && deskTypeFilter === 'all' ? 'var(--primary)' : 'var(--bg-secondary)',
                  color: deskStatusFilter === 'active' && deskTypeFilter === 'all' ? '#ffffff' : 'var(--text-primary)',
                  boxShadow: deskStatusFilter === 'active' && deskTypeFilter === 'all' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none'
                }}
              >
                All Active ({deskCounts.active})
              </button>
              <button
                type="button"
                onClick={() => { setDeskStatusFilter('active'); setDeskTypeFilter('debit'); }}
                style={{
                  border: 'none',
                  borderRadius: '6px',
                  padding: '4px 10px',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  backgroundColor: deskStatusFilter === 'active' && deskTypeFilter === 'debit' ? 'rgba(239, 68, 68, 0.9)' : 'var(--bg-secondary)',
                  color: deskStatusFilter === 'active' && deskTypeFilter === 'debit' ? '#ffffff' : 'var(--danger)',
                  boxShadow: deskStatusFilter === 'active' && deskTypeFilter === 'debit' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none'
                }}
              >
                🔻 Paid Out ({deskCounts.debits})
              </button>
              <button
                type="button"
                onClick={() => { setDeskStatusFilter('active'); setDeskTypeFilter('credit'); }}
                style={{
                  border: 'none',
                  borderRadius: '6px',
                  padding: '4px 10px',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  backgroundColor: deskStatusFilter === 'active' && deskTypeFilter === 'credit' ? 'rgba(34, 197, 94, 0.9)' : 'var(--bg-secondary)',
                  color: deskStatusFilter === 'active' && deskTypeFilter === 'credit' ? '#ffffff' : 'var(--success)',
                  boxShadow: deskStatusFilter === 'active' && deskTypeFilter === 'credit' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none'
                }}
              >
                🟢 Paid In / Income ({deskCounts.credits})
              </button>
              <button
                type="button"
                onClick={() => { setDeskStatusFilter('ignored'); setDeskTypeFilter('all'); }}
                style={{
                  border: 'none',
                  borderRadius: '6px',
                  padding: '4px 10px',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  backgroundColor: deskStatusFilter === 'ignored' ? '#64748b' : 'var(--bg-secondary)',
                  color: deskStatusFilter === 'ignored' ? '#ffffff' : 'var(--text-muted)',
                  boxShadow: deskStatusFilter === 'ignored' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none'
                }}
                title="View rows put on hold/ignored. These will not be committed to the ledger."
              >
                🚫 Ignored / On Hold ({deskCounts.ignored})
              </button>
              <button
                type="button"
                onClick={() => { setDeskStatusFilter('all'); setDeskTypeFilter('all'); }}
                style={{
                  border: 'none',
                  borderRadius: '6px',
                  padding: '4px 10px',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  backgroundColor: deskStatusFilter === 'all' && deskTypeFilter === 'all' ? 'var(--accent)' : 'var(--bg-secondary)',
                  color: deskStatusFilter === 'all' && deskTypeFilter === 'all' ? '#ffffff' : 'var(--text-primary)',
                  boxShadow: deskStatusFilter === 'all' && deskTypeFilter === 'all' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none'
                }}
              >
                Show All ({deskCounts.total})
              </button>

              {/* Bank Account Filter */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginLeft: '6px' }}>
                <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)' }}>Bank:</span>
                <MultiSelectFilter
                  options={importDeskBankOptions}
                  selectedValues={deskBankFilter}
                  onChange={(vals: string[]) => setDeskBankFilter(vals)}
                  placeholder="Select Bank Accounts"
                  style={{ maxWidth: '240px' }}
                />
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <Search size={14} style={{ position: 'absolute', left: '10px', color: 'var(--text-muted)' }} />
                <input
                  type="text"
                  placeholder="Filter payee, ref, nominal, recipient, target..."
                  value={deskSearch}
                  onChange={(e) => setDeskSearch(e.target.value)}
                  style={{
                    padding: '6px 12px 6px 30px',
                    fontSize: '11.5px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-secondary)',
                    color: 'var(--text-primary)',
                    width: '260px'
                  }}
                />
                {deskSearch && (
                  <button
                    type="button"
                    onClick={() => setDeskSearch('')}
                    style={{ position: 'absolute', right: '8px', border: 'none', background: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: '11px' }}
                  >
                    ✕
                  </button>
                )}
              </div>
              <span style={{ fontSize: '11px', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                Showing <strong>{sortedAndFilteredCategorizedRows.length}</strong> of {categorizedRows.length} rows
              </span>
            </div>
          </div>

          {/* In-Desk Multi-Select Bulk Actions Bar */}
          {selectedDeskRowIds.length > 0 && (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '12px',
              padding: '8px 14px',
              backgroundColor: 'rgba(99, 102, 241, 0.08)',
              border: '1px solid rgba(99, 102, 241, 0.25)',
              borderRadius: '8px',
              marginBottom: '10px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontWeight: 600, fontSize: '12px', color: 'var(--accent)' }}>
                  ✓ {selectedDeskRowIds.length} rows selected
                </span>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setSelectedDeskRowIds([])}
                  style={{ fontSize: '11px', padding: '2px 8px' }}
                >
                  Clear Selection
                </button>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <select
                    value={bulkNominalCode}
                    onChange={(e) => setBulkNominalCode(e.target.value)}
                    style={{ fontSize: '11px', padding: '4px 8px', borderRadius: '4px', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-card)' }}
                  >
                    <option value="">-- Bulk Assign Nominal Category --</option>
                    {activeNominalCodes.map(c => (
                      <option key={c.id} value={c.code}>{c.code}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={!bulkNominalCode}
                    onClick={() => {
                      if (!bulkNominalCode) return;
                      setCategorizedRows(prev => prev.map(r => selectedDeskRowIds.includes(r.id) ? { ...r, nominalCode: bulkNominalCode } : r));
                      onShowToast(`Assigned nominal category ${bulkNominalCode} to ${selectedDeskRowIds.length} rows.`, "success");
                      setSelectedDeskRowIds([]);
                      setBulkNominalCode('');
                    }}
                    style={{ fontSize: '11px', padding: '4px 10px' }}
                  >
                    Apply Nominal
                  </button>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <select
                    value={bulkAllocTarget}
                    onChange={(e) => setBulkAllocTarget(e.target.value)}
                    style={{ fontSize: '11px', padding: '4px 8px', borderRadius: '4px', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-card)' }}
                  >
                    <option value="">-- Bulk Assign Allocation Target --</option>
                    <option value="group">🌐 Group (All Companies)</option>
                    <optgroup label="🏢 Companies">
                      {companies.map(c => (
                        <option key={c.id} value={`company:${c.id}`}>{c.name}</option>
                      ))}
                    </optgroup>
                    <optgroup label="📂 Departments">
                      {allAvailableDepts.map(d => (
                        <option key={d} value={`department:${d}`}>{d}</option>
                      ))}
                    </optgroup>
                  </select>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={!bulkAllocTarget}
                    onClick={() => {
                      if (!bulkAllocTarget) return;
                      let type: 'company' | 'department' = 'company';
                      let target: string | string[] = '';
                      if (bulkAllocTarget === 'group') {
                        type = 'company';
                        target = companies.map(c => c.id);
                      } else if (bulkAllocTarget.startsWith('company:')) {
                        type = 'company';
                        target = [bulkAllocTarget.replace('company:', '')];
                      } else if (bulkAllocTarget.startsWith('department:')) {
                        type = 'department';
                        target = [bulkAllocTarget.replace('department:', '')];
                      }
                      setCategorizedRows(prev => prev.map(r => selectedDeskRowIds.includes(r.id) ? { ...r, allocationType: type, allocationTarget: target, selectedStaffIds: [] } : r));
                      onShowToast(`Assigned allocation target to ${selectedDeskRowIds.length} rows.`, "success");
                      setSelectedDeskRowIds([]);
                      setBulkAllocTarget('');
                    }}
                    style={{ fontSize: '11px', padding: '4px 10px' }}
                  >
                    Apply Target
                  </button>
                </div>

                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    setCategorizedRows(prev => prev.map(r => selectedDeskRowIds.includes(r.id) ? { ...r, ignored: true } : r));
                    onShowToast(`Put ${selectedDeskRowIds.length} rows on hold / ignored.`, "info");
                    setSelectedDeskRowIds([]);
                  }}
                  style={{ fontSize: '11px', padding: '4px 10px', display: 'flex', alignItems: 'center', gap: '4px' }}
                  title="Put selected rows on hold so they are omitted from commit"
                >
                  <Ban size={11} /> Ignore Selected
                </button>

                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    setCategorizedRows(prev => prev.map(r => selectedDeskRowIds.includes(r.id) ? { ...r, ignored: false } : r));
                    onShowToast(`Restored ${selectedDeskRowIds.length} rows to active.`, "success");
                    setSelectedDeskRowIds([]);
                  }}
                  style={{ fontSize: '11px', padding: '4px 10px', display: 'flex', alignItems: 'center', gap: '4px' }}
                  title="Restore selected rows back to active"
                >
                  <Eye size={11} /> Restore Selected
                </button>
              </div>
            </div>
          )}

          <div className="table-container" style={{ maxHeight: '480px', overflowY: 'auto' }}>
            <table className="entity-table dense" style={{ fontSize: '11px' }}>
              <thead>
                <tr>
                  <th style={{ width: '32px', textAlign: 'center', padding: '8px 4px' }}>
                    <input
                      type="checkbox"
                      title="Select all visible rows"
                      checked={sortedAndFilteredCategorizedRows.length > 0 && sortedAndFilteredCategorizedRows.every(r => selectedDeskRowIds.includes(r.id))}
                      onChange={(e) => {
                        if (e.target.checked) {
                          const currentIds = new Set(selectedDeskRowIds);
                          sortedAndFilteredCategorizedRows.forEach(r => currentIds.add(r.id));
                          setSelectedDeskRowIds(Array.from(currentIds));
                        } else {
                          const visibleIds = new Set(sortedAndFilteredCategorizedRows.map(r => r.id));
                          setSelectedDeskRowIds(prev => prev.filter(id => !visibleIds.has(id)));
                        }
                      }}
                    />
                  </th>
                  {renderSortHeader('status', 'Status', 'center')}
                  {renderSortHeader('date', 'Date')}
                  {renderSortHeader('bankAccount', 'Bank Account')}
                  {renderSortHeader('payee', 'Description')}
                  {renderSortHeader('reference', 'Reference')}
                  {renderSortHeader('amount', 'Amount', 'right')}
                  {renderSortHeader('type', 'Direction', 'center')}
                  {renderSortHeader('plMonth', 'P&L Month')}
                  {renderSortHeader('nominal', 'Nominal Category')}
                  {renderSortHeader('recipient', 'Recipient')}
                  {renderSortHeader('target', 'Target Location')}
                  {renderSortHeader('taxRate', 'VAT')}
                  <th style={{ whiteSpace: 'nowrap', padding: '8px 10px' }}>Link Credit Sales</th>
                  <th style={{ whiteSpace: 'nowrap', padding: '8px 10px', textAlign: 'center' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {sortedAndFilteredCategorizedRows.length === 0 ? (
                  <tr>
                    <td colSpan={15} style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)' }}>
                      No statement rows match your current filter or search criteria.
                    </td>
                  </tr>
                ) : (
                  sortedAndFilteredCategorizedRows.map((row) => (
                    <tr key={row.id} style={{ opacity: row.committed ? 0.6 : row.ignored ? 0.45 : 1, backgroundColor: row.committed ? 'var(--bg-secondary)' : row.ignored ? 'rgba(100, 116, 139, 0.05)' : 'none' }}>
                      <td style={{ textAlign: 'center', padding: '6px 4px' }}>
                        <input
                          type="checkbox"
                          checked={selectedDeskRowIds.includes(row.id)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedDeskRowIds(prev => [...prev, row.id]);
                            } else {
                              setSelectedDeskRowIds(prev => prev.filter(id => id !== row.id));
                            }
                          }}
                        />
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        {row.committed ? (
                          <CheckCircle2 size={14} style={{ color: 'var(--success)' }} title="Committed to ledger" />
                        ) : row.ignored ? (
                          <span style={{ color: 'var(--text-muted)', fontSize: '10px', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '3px' }} title="Ignored / On Hold (Excluded from commit. Click 'Restore' to re-enable)">
                            <EyeOff size={13} />
                          </span>
                        ) : row.nominalCode ? (
                          <Check size={14} style={{ color: 'var(--warning)' }} title="Mapped (ready to commit)" />
                        ) : (
                          <Clock size={14} style={{ color: 'var(--text-muted)' }} title="Pending nominal mapping" />
                        )}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>{row.date}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <select
                          className="select-filter"
                          value={row.bankAccountId || statementBankAccountId}
                          disabled={row.committed}
                          onChange={(e) => {
                            const bId = e.target.value;
                            const bObj = allRegisteredBankAccounts.find(b => b.id === bId);
                            if (bObj) {
                              handleUpdateCategorizedRow(row.id, 'bankAccountId', bObj.id);
                              handleUpdateCategorizedRow(row.id, 'bankCompanyId', bObj.companyId);
                              handleUpdateCategorizedRow(row.id, 'bankAccountRef', `${bObj.bankName} - ${bObj.accountName}`);
                              if (!row.currency || row.currency === statementCurrency) {
                                handleUpdateCategorizedRow(row.id, 'currency', bObj.currency || 'GBP');
                              }
                            }
                          }}
                          style={{
                            fontSize: '11px',
                            padding: '3px 6px',
                            maxWidth: '135px',
                            backgroundColor: 'var(--bg-secondary)',
                            borderRadius: '4px',
                            border: '1px solid var(--border-color)',
                            color: 'var(--text-primary)'
                          }}
                        >
                          {allRegisteredBankAccounts.map(b => (
                            <option key={b.id} value={b.id}>
                              {b.bankName} ({b.currency})
                            </option>
                          ))}
                        </select>
                      </td>
                      <td style={{ fontWeight: 600 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <span style={{ textDecoration: row.ignored ? 'line-through' : 'none', color: row.ignored ? 'var(--text-muted)' : 'inherit' }}>{row.payee}</span>
                          {row.ignored && (
                            <span style={{ fontSize: '9px', fontWeight: 700, color: 'var(--text-muted)', backgroundColor: 'rgba(100, 116, 139, 0.15)', padding: '1px 6px', borderRadius: '4px' }}>
                              🚫 On Hold / Ignored
                            </span>
                          )}
                          {(row.isContra || row.nominalCode?.includes('1100') || row.nominalCode?.toLowerCase().includes('contra')) && (
                            <span style={{ fontSize: '9px', fontWeight: 700, color: 'var(--accent)', backgroundColor: 'rgba(99, 102, 241, 0.12)', padding: '1px 6px', borderRadius: '4px' }}>
                              🔄 Internal Contra (Overheads Excluded)
                            </span>
                          )}
                          {(row.isIntercompany || row.nominalCode?.includes('1200') || row.nominalCode?.toLowerCase().includes('intercompany')) && (
                            <span style={{ fontSize: '9px', fontWeight: 700, color: '#0284c7', backgroundColor: 'rgba(14, 165, 233, 0.12)', padding: '1px 6px', borderRadius: '4px' }}>
                              🏢 Intercompany (Overheads Excluded)
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        {row.reference ? (
                          <span style={{ fontSize: '10.5px', fontFamily: 'monospace', color: 'var(--text-secondary)' }}>
                            {row.reference}
                          </span>
                        ) : (
                          <span style={{ color: 'var(--text-muted)', fontSize: '10px' }}>—</span>
                        )}
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: row.amount < 0 ? 'var(--danger)' : 'var(--success)', whiteSpace: 'nowrap' }}>
                        {(() => {
                          const rowCur = row.currency || statementCurrency || 'GBP';
                          const curSymbol = symbolMap[rowCur] || `${rowCur} `;
                          const effectiveRate = row.fxRate || (rowCur === statementCurrency ? statementFxRate : 0) || FX_RATES[rowCur] || 1.0;
                          const effectiveGbp = row.amountGBP !== undefined ? row.amountGBP : (Math.abs(row.amount) * effectiveRate);

                          return (
                            <>
                              {curSymbol}{Math.abs(row.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                              {rowCur !== 'GBP' && (
                                <div 
                                  style={{ fontSize: '10px', color: 'var(--text-muted)', fontWeight: 'normal', marginTop: '2px' }} 
                                  title={`Historical FX Rate on ${row.date || 'transaction date'}: 1 ${rowCur} = £${effectiveRate.toFixed(6)}`}
                                >
                                  ≈ £{effectiveGbp.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  <span style={{ fontSize: '9px', opacity: 0.85, marginLeft: '4px', backgroundColor: 'var(--bg-card)', padding: '1px 4px', borderRadius: '3px', border: '1px solid var(--border-color)' }}>
                                    {rowCur} @{effectiveRate.toFixed(4)}
                                  </span>
                                </div>
                              )}
                            </>
                          );
                        })()}
                      </td>

                      {/* Direction Pill (Clickable toggle between Credit & Debit) */}
                      <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                        {row.isCredit ? (
                          <button
                            type="button"
                            onClick={() => !row.committed && handleToggleRowDirection(row.id)}
                            disabled={row.committed}
                            title="Click to switch direction to Paid Out (Debit)"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px',
                              padding: '2px 8px',
                              borderRadius: '12px',
                              fontSize: '10.5px',
                              fontWeight: 700,
                              backgroundColor: 'rgba(34, 197, 94, 0.12)',
                              color: 'var(--success)',
                              border: '1px solid rgba(34, 197, 94, 0.25)',
                              cursor: row.committed ? 'default' : 'pointer'
                            }}
                          >
                            🟢 Paid In
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => !row.committed && handleToggleRowDirection(row.id)}
                            disabled={row.committed}
                            title="Click to switch direction to Paid In (Credit)"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px',
                              padding: '2px 8px',
                              borderRadius: '12px',
                              fontSize: '10.5px',
                              fontWeight: 700,
                              backgroundColor: 'rgba(239, 68, 68, 0.12)',
                              color: 'var(--danger)',
                              border: '1px solid rgba(239, 68, 68, 0.25)',
                              cursor: row.committed ? 'default' : 'pointer'
                            }}
                          >
                            🔻 Paid Out
                          </button>
                        )}
                      </td>

                      {/* P&L Month Selector */}
                      <td>
                        <input 
                          type="month"
                          value={row.plMonth}
                          onChange={(e) => handleUpdateCategorizedRow(row.id, 'plMonth', e.target.value)}
                          disabled={row.committed}
                          style={{ padding: '4px', fontSize: '11px', width: '110px' }}
                        />
                      </td>

                      {/* Nominal Category Selector */}
                      <td>
                        <select
                          value={row.nominalCode}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val === 'quick_add_nominal') {
                              setQuickAddRowId(row.id);
                              setNewNominalCodeId('');
                              setNewNominalCodeName('');
                              setNewNominalType('indirect');
                              setQuickAddNominalOpen(true);
                            } else {
                              handleUpdateCategorizedRow(row.id, 'nominalCode', val);
                            }
                          }}
                          disabled={row.committed}
                          style={{ padding: '4px', fontSize: '11px', width: '160px' }}
                        >
                          <option value="">-- Unmapped --</option>
                          <option value="quick_add_nominal" style={{ color: 'var(--primary)', fontWeight: 'bold' }}>
                            ➕ Add New Nominal Code...
                          </option>
                          {activeNominalCodes.map(c => (
                            <option key={c.id} value={c.code}>{c.code}</option>
                          ))}
                        </select>
                      </td>

                      {/* Recipient Linkage (Vendor/Staff) */}
                      <td>
                        <select
                          value={row.recipientType !== 'other' ? `${row.recipientType}:${row.recipientId}` : 'other'}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val === 'other') {
                              handleUpdateCategorizedRow(row.id, 'recipientType', 'other');
                              handleUpdateCategorizedRow(row.id, 'recipientId', '');
                            } else if (val === 'register_vendor') {
                              setQuickVendorRowId(row.id);
                              setQuickVendorName(row.payee);
                              setQuickVendorCategory('Software License');
                            } else {
                              const [type, id] = val.split(':');
                              handleUpdateCategorizedRow(row.id, 'recipientType', type);
                              handleUpdateCategorizedRow(row.id, 'recipientId', id);

                              if (type === 'vendor') {
                                const vendorObj = vendors.find(v => v.id === id);
                                const vContracts = contracts.filter(c => c.vendorId === id || (c.vendorName && vendorObj && c.vendorName.toLowerCase().includes(vendorObj.name.toLowerCase())));
                                const vContractIds = vContracts.map(c => c.id);

                                // Auto-populate seat assigned staff users
                                const assignedStaffIds = assetAssignments
                                  .filter(a => vContractIds.includes(a.contractId))
                                  .map(a => a.staffId)
                                  .filter(Boolean);

                                if (assignedStaffIds.length > 0) {
                                  handleUpdateCategorizedRow(row.id, 'allocationType', 'staff');
                                  handleUpdateCategorizedRow(row.id, 'selectedStaffIds', assignedStaffIds);
                                  handleUpdateCategorizedRow(row.id, 'allocationTarget', '');
                                  onShowToast(`🔌 Auto-populated ${assignedStaffIds.length} seat users from Vendor Asset (${vendorObj?.name})!`, "success");
                                } else if (vContracts.length > 0 && Array.isArray(vContracts[0].splits)) {
                                  const compTargets = vContracts[0].splits.filter((sp: any) => sp.type === 'company').map((sp: any) => sp.targetId);
                                  if (compTargets.length > 0) {
                                    handleUpdateCategorizedRow(row.id, 'allocationType', 'company');
                                    handleUpdateCategorizedRow(row.id, 'allocationTarget', compTargets);
                                    handleUpdateCategorizedRow(row.id, 'selectedStaffIds', []);
                                    onShowToast(`🔌 Auto-populated company cost splits from Vendor Asset (${vendorObj?.name})!`, "success");
                                  }
                                }
                              } else if (type === 'staff') {
                                const staffMember = staff.find(s => s.id === id);
                                handleUpdateCategorizedRow(row.id, 'allocationType', 'staff');
                                handleUpdateCategorizedRow(row.id, 'selectedStaffIds', [id]);
                                handleUpdateCategorizedRow(row.id, 'allocationTarget', '');
                                onShowToast(`👤 Auto-allocated salary/payroll cost to ${staffMember?.fullName}`, "success");
                              }
                            }
                          }}
                          disabled={row.committed}
                          style={{ padding: '4px', fontSize: '11px', width: '150px' }}
                        >
                          <option value="other">-- General Recipient --</option>
                          <option value="register_vendor" style={{ color: 'var(--primary)', fontWeight: 'bold' }}>
                            ➕ Register "{row.payee}"...
                          </option>
                          <optgroup label="Registered Vendors">
                            {vendors.map(v => (
                              <option key={v.id} value={`vendor:${v.id}`}>{v.name}</option>
                            ))}
                          </optgroup>
                          <optgroup label="Active Staff / Consultants">
                            {staff.filter(s => s.status !== 'exited').map(s => (
                              <option key={s.id} value={`staff:${s.id}`}>{s.fullName}</option>
                            ))}
                          </optgroup>
                          {staff.some(s => s.status === 'exited') && (
                            <optgroup label="Exited / Past Staff & Freelancers">
                              {staff.filter(s => s.status === 'exited').map(s => (
                                <option key={s.id} value={`staff:${s.id}`}>{s.fullName} (Exited)</option>
                              ))}
                            </optgroup>
                          )}
                        </select>
                        
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '4px' }}>
                          {row.linkedPayrollCellId ? (() => {
                            const [sid, m] = row.linkedPayrollCellId.split('_');
                            const staffMember = staff.find(s => s.id === sid);
                            return (
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '9px', backgroundColor: 'rgba(16, 185, 129, 0.1)', color: 'var(--success)', padding: '2px 6px', borderRadius: '4px', fontWeight: 600 }}>
                                <span>✓ Paid: {staffMember?.fullName || 'Staff'} ({m})</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    handleUpdateCategorizedRow(row.id, 'linkedPayrollCellId', null);
                                  }}
                                  style={{ background: 'none', border: 'none', color: 'var(--danger)', cursor: 'pointer', padding: 0, fontSize: '9px' }}
                                  title="Remove payroll linkage"
                                >
                                  ✕
                                </button>
                              </div>
                            );
                          })() : (
                            <button
                              type="button"
                              onClick={() => {
                                setLinkingPayrollExpId(row.id);
                                setLinkingStaffId(row.recipientType === 'staff' ? row.recipientId : '');
                                setLinkingMonth(row.plMonth || '2026-07');
                              }}
                              disabled={row.committed}
                              style={{
                                background: 'rgba(99, 102, 241, 0.08)',
                                border: '1px dashed rgba(99, 102, 241, 0.3)',
                                borderRadius: '4px',
                                color: 'var(--primary)',
                                fontSize: '10px',
                                fontWeight: 600,
                                padding: '2px 4px',
                                cursor: 'pointer',
                                textAlign: 'center',
                                opacity: row.committed ? 0.5 : 1
                              }}
                            >
                              🔗 Link to Payroll
                            </button>
                          )}
                        </div>
                      </td>

                      {/* Target Selector Button */}
                      <td>
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => {
                            setAllocatingRowId(row.id);
                            const rawTarget = row.allocationTarget || [];
                            const targetArray = Array.isArray(rawTarget) ? (rawTarget as string[]) : [rawTarget].filter(Boolean) as string[];
                            const type = row.allocationType || 'company';
                            const validTarget = type === 'company'
                              ? targetArray.filter(tid => companies.some(c => c.id === tid))
                              : type === 'department'
                                ? targetArray.filter(d => allAvailableDepts.includes(d))
                                : targetArray;
                            setAllocatingType(type);
                            setAllocatingTarget(validTarget);
                            setAllocatingStaffIds(row.selectedStaffIds || []);
                            setAllocatingMode(row.allocationMode || 'auto');
                            setAllocatingManualShares(row.manualAllocationShares || {});
                            setAllocationSearch('');
                            setExpandedSections({
                              company: type === 'company' || !type,
                              department: type === 'department',
                              staff: type === 'staff'
                            });
                          }}
                          disabled={row.committed}
                          style={{ 
                            padding: '4px 8px', 
                            fontSize: '11px', 
                            width: '130px', 
                            whiteSpace: 'nowrap', 
                            overflow: 'hidden', 
                            textOverflow: 'ellipsis',
                            textAlign: 'left'
                          }}
                        >
                          {(() => {
                            if (row.allocationType === 'company') {
                              const targets = Array.isArray(row.allocationTarget) ? row.allocationTarget : [row.allocationTarget].filter(Boolean);
                              if (targets.length === 0) return '🏢 Choose Company';
                              const names = targets.map(tid => companies.find(c => c.id === tid)?.name).filter(Boolean);
                              return `🏢 ${names.join(', ')}`;
                            }
                            if (row.allocationType === 'department') {
                              const targets = Array.isArray(row.allocationTarget) ? row.allocationTarget : [row.allocationTarget].filter(Boolean);
                              if (targets.length === 0) return '📂 Choose Dept';
                              return `📂 Dept: ${targets.join(', ')}`;
                            }
                            if (row.allocationType === 'staff') {
                              const count = row.selectedStaffIds?.length || 0;
                              return `👥 ${count} staff split${count !== 1 ? 's' : ''}`;
                            }
                            return '🎯 Click to Allocate';
                          })()}
                        </button>
                      </td>

                      {/* VAT Rate Selector */}
                      <td>
                        <select
                          value={row.taxRate !== undefined ? row.taxRate : 0}
                          onChange={(e) => handleUpdateCategorizedRow(row.id, 'taxRate', Number(e.target.value))}
                          disabled={row.committed}
                          style={{ padding: '4px', fontSize: '11px', width: '85px' }}
                        >
                          <option value="0">0% (Exempt)</option>
                          <option value="20">20% (Std)</option>
                          <option value="5">5% (Red)</option>
                        </select>
                      </td>

                      {/* Link Credit to placement sales invoice */}
                      <td>
                        {row.isCredit ? (
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={() => {
                              setLinkingRowId(row.id);
                              setLinkingPlacementId(row.linkedPlacementId || '');
                              setPlacementSearch('');
                            }}
                            disabled={row.committed}
                            style={{ 
                              padding: '4px 8px', 
                              fontSize: '11px', 
                              width: '150px', 
                              whiteSpace: 'nowrap', 
                              overflow: 'hidden', 
                              textOverflow: 'ellipsis',
                              textAlign: 'left',
                              border: row.linkedPlacementId ? '1px solid var(--success)' : '1px solid var(--border-color)',
                              color: row.linkedPlacementId ? 'var(--success)' : 'var(--text-primary)'
                            }}
                          >
                            {(() => {
                              if (row.linkedPlacementId) {
                                const p = placements.find(x => x.id === row.linkedPlacementId);
                                return p ? `🔗 ${p.placementId} (${p.clientCompany})` : '🔗 Link Placement';
                              }
                              return '🔗 Link Placement';
                            })()}
                          </button>
                        ) : (
                          <span style={{ color: 'var(--text-muted)' }}>Debit</span>
                        )}
                      </td>

                      {/* Row Actions: Ignore/Hold Toggle & Delete */}
                      <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={() => handleToggleRowIgnored(row.id)}
                            disabled={row.committed}
                            style={{
                              padding: '3px 8px',
                              fontSize: '10.5px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              backgroundColor: row.ignored ? 'rgba(99, 102, 241, 0.12)' : 'var(--bg-secondary)',
                              borderColor: row.ignored ? 'var(--primary)' : 'var(--border-color)',
                              color: row.ignored ? 'var(--primary)' : 'var(--text-secondary)'
                            }}
                            title={row.ignored ? "Restore this row to active categorization" : "Ignore / omit this row for now (saved on hold, won't be committed to ledger)"}
                          >
                            {row.ignored ? (
                              <>
                                <Eye size={12} />
                                <span>Restore</span>
                              </>
                            ) : (
                              <>
                                <EyeOff size={12} />
                                <span>Ignore</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            className="btn-danger"
                            onClick={() => {
                              if (window.confirm("Permanently delete this row from the statement? (To omit temporarily instead, click 'Ignore')")) {
                                setCategorizedRows(prev => prev.filter(r => r.id !== row.id));
                              }
                            }}
                            disabled={row.committed}
                            style={{ padding: '3px 6px', fontSize: '10px' }}
                            title="Permanently remove this row"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </td>
                  </tr>
                )))}
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', gap: '12px', borderTop: '1px solid var(--border-color)', paddingTop: '16px' }}>
            <button type="button" className="btn-secondary" onClick={() => setImportStep(2)}>
              Back to Mappings
            </button>
          </div>

        </div>
      )}

      {/* Target Allocation Popup Modal */}
      {allocatingRowId !== null && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.65)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 10050,
          animation: 'fadeIn 0.2s'
        }}>
          <div style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '12px',
            width: '95%',
            maxWidth: '520px',
            padding: '24px',
            boxShadow: 'var(--shadow-xl)',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '12px' }}>
              <div>
                <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--text-primary)', margin: 0 }}>
                  Select Target Allocation Cost Center
                </h3>
                <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                  Assign where this expense amount should be routed.
                </span>
              </div>
              <button 
                type="button" 
                onClick={() => setAllocatingRowId(null)}
                style={{ border: 'none', background: 'none', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '18px' }}
              >
                ✕
              </button>
            </div>

            <div style={{ display: 'flex', gap: '8px' }}>
              <input 
                type="text" 
                className="form-input" 
                placeholder="Search allocation targets by name..."
                value={allocationSearch}
                onChange={(e) => setAllocationSearch(e.target.value)}
                style={{ fontSize: '12px', padding: '8px', width: '100%' }}
              />
            </div>

            {allocatingType !== 'global' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', backgroundColor: 'var(--bg-secondary)', padding: '10px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-secondary)' }}>Split Allocation Mode:</span>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => setAllocatingMode('auto')}
                    style={{
                      flex: 1,
                      padding: '6px 12px',
                      fontSize: '11px',
                      borderRadius: '4px',
                      cursor: 'pointer',
                      border: '1px solid var(--border-color)',
                      backgroundColor: allocatingMode === 'auto' ? 'var(--primary)' : 'var(--bg-card)',
                      color: allocatingMode === 'auto' ? '#fff' : 'var(--text-primary)',
                      fontWeight: 600
                    }}
                  >
                    Automatic (Staff Weighted)
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllocatingMode('manual')}
                    style={{
                      flex: 1,
                      padding: '6px 12px',
                      fontSize: '11px',
                      borderRadius: '4px',
                      cursor: 'pointer',
                      border: '1px solid var(--border-color)',
                      backgroundColor: allocatingMode === 'manual' ? 'var(--primary)' : 'var(--bg-card)',
                      color: allocatingMode === 'manual' ? '#fff' : 'var(--text-primary)',
                      fontWeight: 600
                    }}
                  >
                    Manual Override (%)
                  </button>
                </div>
              </div>
            )}

            <div style={{ maxHeight: '320px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px', paddingRight: '4px' }}>
              <div 
                onClick={() => {
                  setAllocatingType('global');
                  setAllocatingTarget([]);
                  setAllocatingStaffIds([]);
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '12px',
                  backgroundColor: allocatingType === 'global' ? 'rgba(99, 102, 241, 0.08)' : 'transparent',
                  border: allocatingType === 'global' ? '1px solid var(--primary)' : '1px solid var(--border-color)',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  transition: 'all 0.2s'
                }}
              >
                <input type="radio" checked={allocatingType === 'global'} readOnly style={{ cursor: 'pointer' }} />
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)' }}>🌎 Whole Corporate Group</div>
                  <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Allocate cost to global company overhead</div>
                </div>
              </div>

              <div>
                <div 
                  onClick={() => setExpandedSections(prev => ({ ...prev, company: !prev.company }))}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '12px',
                    backgroundColor: 'var(--bg-secondary)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    cursor: 'pointer',
                    fontWeight: 600,
                    fontSize: '13px',
                    color: 'var(--text-primary)'
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    🏢 Companies 
                    {allocatingType === 'company' && allocatingTarget.length > 0 && (
                      <span style={{ fontSize: '10px', backgroundColor: 'var(--primary)', color: '#fff', padding: '1px 6px', borderRadius: '10px' }}>
                        Active ({allocatingTarget.length} selected)
                      </span>
                    )}
                  </span>
                  <span style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>{expandedSections.company ? '▼' : '▶'}</span>
                </div>
                {expandedSections.company && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', border: '1px solid var(--border-color)', borderTop: 'none', borderRadius: '0 0 8px 8px', padding: '8px', backgroundColor: 'var(--bg-secondary)', maxHeight: '180px', overflowY: 'auto' }}>
                    {companies
                      .filter(c => c.name.toLowerCase().includes(allocationSearch.toLowerCase()))
                      .map(c => {
                        const isChecked = allocatingType === 'company' && allocatingTarget.includes(c.id);
                        return (
                          <label key={c.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px', borderRadius: '4px', cursor: 'pointer', backgroundColor: isChecked ? 'rgba(99, 102, 241, 0.06)' : 'transparent', margin: 0 }}>
                            <span style={{ fontSize: '12px', color: 'var(--text-primary)', fontWeight: isChecked ? 600 : 'normal' }}>{c.name}</span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              {isChecked && allocatingMode === 'manual' && (
                                <input 
                                  type="number"
                                  min="0"
                                  max="100"
                                  placeholder="%"
                                  value={allocatingManualShares[c.id] || ''}
                                  onChange={(e) => {
                                    const val = Math.min(100, Math.max(0, parseInt(e.target.value, 10) || 0));
                                    setAllocatingManualShares(prev => ({ ...prev, [c.id]: val }));
                                  }}
                                  onClick={(e) => e.stopPropagation()}
                                  style={{ width: '55px', fontSize: '11px', padding: '2px 4px', textAlign: 'right', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)', border: '1px solid var(--border-color)', borderRadius: '4px' }}
                                />
                              )}
                              <input 
                                type="checkbox"
                                checked={isChecked}
                                onChange={(e) => {
                                  let current = allocatingType === 'company' ? [...allocatingTarget] : [];
                                  if (e.target.checked) {
                                    if (!current.includes(c.id)) current.push(c.id);
                                  } else {
                                    current = current.filter(id => id !== c.id);
                                    const newShares = { ...allocatingManualShares };
                                    delete newShares[c.id];
                                    setAllocatingManualShares(newShares);
                                  }
                                  setAllocatingType('company');
                                  setAllocatingTarget(current);
                                  setAllocatingStaffIds([]);
                                }}
                              />
                            </div>
                          </label>
                        );
                      })}
                  </div>
                )}
              </div>

              <div>
                <div 
                  onClick={() => setExpandedSections(prev => ({ ...prev, department: !prev.department }))}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '12px',
                    backgroundColor: 'var(--bg-secondary)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    cursor: 'pointer',
                    fontWeight: 600,
                    fontSize: '13px',
                    color: 'var(--text-primary)'
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    📂 Departments 
                    {allocatingType === 'department' && allocatingTarget.length > 0 && (
                      <span style={{ fontSize: '10px', backgroundColor: 'var(--accent)', color: '#fff', padding: '1px 6px', borderRadius: '10px' }}>
                        Active ({allocatingTarget.length} selected)
                      </span>
                    )}
                  </span>
                  <span style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>{expandedSections.department ? '▼' : '▶'}</span>
                </div>
                {expandedSections.department && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', border: '1px solid var(--border-color)', borderTop: 'none', borderRadius: '0 0 8px 8px', padding: '8px', backgroundColor: 'var(--bg-secondary)', maxHeight: '180px', overflowY: 'auto' }}>
                    {allAvailableDepts
                      .filter(d => d.toLowerCase().includes(allocationSearch.toLowerCase()))
                      .map(d => {
                        const isChecked = allocatingType === 'department' && allocatingTarget.includes(d);
                        return (
                          <label key={d} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px', borderRadius: '4px', cursor: 'pointer', backgroundColor: isChecked ? 'rgba(99, 102, 241, 0.06)' : 'transparent', margin: 0 }}>
                            <span style={{ fontSize: '12px', color: 'var(--text-primary)', fontWeight: isChecked ? 600 : 'normal' }}>{d}</span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              {isChecked && allocatingMode === 'manual' && (
                                <input 
                                  type="number"
                                  min="0"
                                  max="100"
                                  placeholder="%"
                                  value={allocatingManualShares[d] || ''}
                                  onChange={(e) => {
                                    const val = Math.min(100, Math.max(0, parseInt(e.target.value, 10) || 0));
                                    setAllocatingManualShares(prev => ({ ...prev, [d]: val }));
                                  }}
                                  onClick={(e) => e.stopPropagation()}
                                  style={{ width: '55px', fontSize: '11px', padding: '2px 4px', textAlign: 'right', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)', border: '1px solid var(--border-color)', borderRadius: '4px' }}
                                />
                              )}
                              <input 
                                type="checkbox"
                                checked={isChecked}
                                onChange={(e) => {
                                  let current = allocatingType === 'department' ? [...allocatingTarget] : [];
                                  if (e.target.checked) {
                                    if (!current.includes(d)) current.push(d);
                                  } else {
                                    current = current.filter(name => name !== d);
                                    const newShares = { ...allocatingManualShares };
                                    delete newShares[d];
                                    setAllocatingManualShares(newShares);
                                  }
                                  setAllocatingType('department');
                                  setAllocatingTarget(current);
                                  setAllocatingStaffIds([]);
                                }}
                              />
                            </div>
                          </label>
                        );
                      })}
                  </div>
                )}
              </div>

              <div>
                <div 
                  onClick={() => setExpandedSections(prev => ({ ...prev, staff: !prev.staff }))}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '12px',
                    backgroundColor: 'var(--bg-secondary)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    cursor: 'pointer',
                    fontWeight: 600,
                    fontSize: '13px',
                    color: 'var(--text-primary)'
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    👥 Recruiters (Staff) 
                    {allocatingType === 'staff' && allocatingStaffIds.length > 0 && (
                      <span style={{ fontSize: '10px', backgroundColor: 'var(--warning)', color: '#000', padding: '1px 6px', borderRadius: '10px', fontWeight: 700 }}>
                        Active ({allocatingStaffIds.length} selected)
                      </span>
                    )}
                  </span>
                  <span style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>{expandedSections.staff ? '▼' : '▶'}</span>
                </div>
                {expandedSections.staff && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', border: '1px solid var(--border-color)', borderTop: 'none', borderRadius: '0 0 8px 8px', padding: '8px', backgroundColor: 'var(--bg-secondary)', maxHeight: '180px', overflowY: 'auto' }}>
                    {staff
                      .filter(s => s.fullName.toLowerCase().includes(allocationSearch.toLowerCase()))
                      .map(s => {
                        const isChecked = allocatingType === 'staff' && allocatingStaffIds.includes(s.id);
                        return (
                          <label key={s.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px', borderRadius: '4px', cursor: 'pointer', backgroundColor: isChecked ? 'rgba(99, 102, 241, 0.06)' : 'transparent', margin: 0 }}>
                            <div style={{ display: 'flex', flexDirection: 'column' }}>
                              <span style={{ fontSize: '12px', color: 'var(--text-primary)', fontWeight: isChecked ? 600 : 'normal' }}>{s.fullName}</span>
                              <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>{s.department || 'No Dept'}</span>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              {isChecked && allocatingMode === 'manual' && (
                                <input 
                                  type="number"
                                  min="0"
                                  max="100"
                                  placeholder="%"
                                  value={allocatingManualShares[s.id] || ''}
                                  onChange={(e) => {
                                    const val = Math.min(100, Math.max(0, parseInt(e.target.value, 10) || 0));
                                    setAllocatingManualShares(prev => ({ ...prev, [s.id]: val }));
                                  }}
                                  onClick={(e) => e.stopPropagation()}
                                  style={{ width: '55px', fontSize: '11px', padding: '2px 4px', textAlign: 'right', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)', border: '1px solid var(--border-color)', borderRadius: '4px' }}
                                />
                              )}
                              <input 
                                type="checkbox"
                                checked={isChecked}
                                onChange={(e) => {
                                  let current = allocatingType === 'staff' ? [...allocatingStaffIds] : [];
                                  if (e.target.checked) {
                                    if (!current.includes(s.id)) current.push(s.id);
                                  } else {
                                    current = current.filter(id => id !== s.id);
                                    const newShares = { ...allocatingManualShares };
                                    delete newShares[s.id];
                                    setAllocatingManualShares(newShares);
                                  }
                                  setAllocatingType('staff');
                                  setAllocatingStaffIds(current);
                                  setAllocatingTarget([]);
                                }}
                              />
                            </div>
                          </label>
                        );
                      })}
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', gap: '12px', borderTop: '1px solid var(--border-color)', paddingTop: '12px', marginTop: '4px' }}>
              <button 
                type="button" 
                className="btn-primary" 
                style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => {
                  let finalTarget = allocatingTarget;
                  if (allocatingType === 'company') {
                    finalTarget = (Array.isArray(finalTarget) ? finalTarget : [finalTarget].filter(Boolean))
                      .filter(tid => companies.some(c => c.id === tid));
                    if (finalTarget.length === 0 && companies[0]) {
                      finalTarget = [companies[0].id];
                    }
                  } else if (allocatingType === 'department') {
                    finalTarget = (Array.isArray(finalTarget) ? finalTarget : [finalTarget].filter(Boolean))
                      .filter(d => allAvailableDepts.includes(d));
                    if (finalTarget.length === 0 && allAvailableDepts[0]) {
                      finalTarget = [allAvailableDepts[0]];
                    }
                  } else if (allocatingType === 'staff') {
                    if (allocatingStaffIds.length === 0) {
                      onShowToast("Please select at least one staff member.", "warning");
                      return;
                    }
                    finalTarget = allocatingStaffIds.filter(sid => staff.some(s => s.id === sid));
                  } else if (allocatingType === 'global') {
                    finalTarget = [];
                  }

                  if (allocatingType !== 'global' && allocatingMode === 'manual') {
                    let totalPercent = 0;
                    finalTarget.forEach(tid => {
                      totalPercent += parseInt(String(allocatingManualShares[tid] || 0), 10);
                    });
                    if (totalPercent !== 100) {
                      onShowToast(`Manual split percentages must sum to exactly 100% (currently ${totalPercent}%).`, "warning");
                      return;
                    }
                  }

                  handleUpdateCategorizedRow(allocatingRowId, 'allocationType', allocatingType);
                  if (allocatingType === 'staff') {
                    handleUpdateCategorizedRow(allocatingRowId, 'selectedStaffIds', allocatingStaffIds);
                    handleUpdateCategorizedRow(allocatingRowId, 'allocationTarget', '');
                  } else {
                    handleUpdateCategorizedRow(allocatingRowId, 'allocationTarget', finalTarget);
                    handleUpdateCategorizedRow(allocatingRowId, 'selectedStaffIds', []);
                  }
                  handleUpdateCategorizedRow(allocatingRowId, 'allocationMode', allocatingMode);
                  handleUpdateCategorizedRow(allocatingRowId, 'manualAllocationShares', allocatingManualShares);
                  
                  setAllocatingRowId(null);
                }}
              >
                Apply Allocation
              </button>
              <button type="button" className="btn-secondary" style={{ flex: 1, justifyContent: 'center' }} onClick={() => setAllocatingRowId(null)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Placement Linkage Popup Modal */}
      {linkingRowId !== null && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.65)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 9999,
          animation: 'fadeIn 0.2s'
        }}>
          <div style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '12px',
            width: '90%',
            maxWidth: '750px',
            padding: '24px',
            boxShadow: 'var(--shadow-xl)',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '12px' }}>
              <h3 style={{ fontSize: '15px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '8px' }}>
                🔗 Select Sales Placement / Invoice to Link Credit
              </h3>
              <button type="button" onClick={() => setLinkingRowId(null)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', fontSize: '18px', cursor: 'pointer' }}>
                ✕
              </button>
            </div>

            <input
              type="text"
              className="form-input"
              value={placementSearch}
              onChange={(e) => setPlacementSearch(e.target.value)}
              placeholder="Search by candidate name, client company, or placement ID..."
              style={{ fontSize: '13px', padding: '10px' }}
            />

            <div style={{ maxHeight: '300px', overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: '6px' }}>
              <table className="entity-table dense" style={{ fontSize: '11px', width: '100%' }}>
                <thead style={{ position: 'sticky', top: 0, backgroundColor: 'var(--bg-secondary)', zIndex: 1 }}>
                  <tr>
                    <th>Placement ID</th>
                    <th>Client Company</th>
                    <th>Candidate</th>
                    <th style={{ textAlign: 'right' }}>Gross Fee</th>
                    <th>Start Date</th>
                    <th>Status</th>
                    <th style={{ textAlign: 'center' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {placements
                    .filter(p => {
                      if (p.netScoreValue <= 0) return false;
                      const term = placementSearch.toLowerCase();
                      return (
                        (p.placementId || '').toLowerCase().includes(term) ||
                        (p.clientCompany || '').toLowerCase().includes(term) ||
                        (p.candidateName || '').toLowerCase().includes(term)
                      );
                    })
                    .map(p => {
                      const isSelected = linkingPlacementId === p.id;
                      return (
                        <tr 
                          key={p.id} 
                          onClick={() => setLinkingPlacementId(isSelected ? '' : p.id)}
                          style={{ 
                            cursor: 'pointer',
                            backgroundColor: isSelected ? 'rgba(99, 102, 241, 0.08)' : 'transparent',
                            borderLeft: isSelected ? '3px solid var(--primary)' : '3px solid transparent'
                          }}
                        >
                          <td style={{ fontWeight: 600 }}>{p.placementId}</td>
                          <td>{p.clientCompany}</td>
                          <td style={{ fontWeight: 500 }}>{p.candidateName}</td>
                          <td style={{ textAlign: 'right', fontWeight: 600 }}>
                            £{p.netScoreValue?.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>
                          <td>{p.startDate}</td>
                          <td>
                            <span style={{
                              fontSize: '9px',
                              padding: '2px 6px',
                              borderRadius: '4px',
                              fontWeight: 600,
                              backgroundColor: p.clientPaymentStatus === 'paid' ? 'rgba(16,185,129,0.1)' : 'rgba(245,158,11,0.1)',
                              color: p.clientPaymentStatus === 'paid' ? 'var(--success)' : 'var(--warning)'
                            }}>
                              {p.clientPaymentStatus === 'paid' ? 'Paid' : 'Unpaid'}
                            </span>
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <button
                              type="button"
                              className={isSelected ? "btn-primary" : "btn-secondary"}
                              style={{ padding: '2px 8px', fontSize: '10px' }}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleUpdateCategorizedRow(linkingRowId, 'linkedPlacementId', p.id);
                                setLinkingRowId(null);
                              }}
                            >
                              Select
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>

            <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end', borderTop: '1px solid var(--border-color)', paddingTop: '12px' }}>
              <button 
                type="button"
                className="btn-secondary"
                onClick={() => {
                  handleUpdateCategorizedRow(linkingRowId, 'linkedPlacementId', '');
                  setLinkingRowId(null);
                }}
              >
                Clear Link
              </button>
              <button 
                type="button"
                className="btn-primary"
                onClick={() => {
                  handleUpdateCategorizedRow(linkingRowId, 'linkedPlacementId', linkingPlacementId);
                  setLinkingRowId(null);
                }}
              >
                Save Link
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Payroll Linkage Popup Modal */}
      {linkingPayrollExpId !== null && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.65)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 9999,
          animation: 'fadeIn 0.2s'
        }}>
          <div style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '12px',
            width: '90%',
            maxWidth: '450px',
            padding: '24px',
            boxShadow: 'var(--shadow-xl)',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '12px' }}>
              <h3 style={{ fontSize: '15px', fontWeight: 600, margin: 0 }}>
                🔗 Reconcile Transaction with Payroll Roster
              </h3>
              <button type="button" onClick={() => setLinkingPayrollExpId(null)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', fontSize: '18px', cursor: 'pointer' }}>
                ✕
              </button>
            </div>

            {(() => {
              const matchedRow = categorizedRows.find(e => e.id === linkingPayrollExpId);
              if (!matchedRow) return <p style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Transaction details not found.</p>;

              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                  <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '12px', borderRadius: '6px', fontSize: '12px', border: '1px solid var(--border-color)' }}>
                    <div style={{ fontWeight: 600 }}>{matchedRow.payee?.split(' [Ref:')[0]}</div>
                    <div style={{ color: 'var(--text-secondary)', marginTop: '4px' }}>
                      Date: {matchedRow.date} &bull; Amount: £{matchedRow.amount?.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </div>
                  </div>

                  <div className="form-group">
                    <label className="form-label">Select Staff Member <span>*</span></label>
                    <select
                      className="select-filter"
                      value={linkingStaffId}
                      onChange={(e) => setLinkingStaffId(e.target.value)}
                      style={{ width: '100%', padding: '8px', fontSize: '13px', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', color: 'var(--text-primary)', borderRadius: '4px' }}
                    >
                      <optgroup label="Active Staff">
                        {staff.filter(s => s.status !== 'exited').map(s => (
                          <option key={s.id} value={s.id}>{s.fullName}</option>
                        ))}
                      </optgroup>
                      {staff.some(s => s.status === 'exited') && (
                        <optgroup label="Exited / Past Staff">
                          {staff.filter(s => s.status === 'exited').map(s => (
                            <option key={s.id} value={s.id}>{s.fullName} (Exited)</option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </div>

                  <div className="form-group">
                    <label className="form-label">Select Target Payroll Month <span>*</span></label>
                    <select
                      className="select-filter"
                      value={linkingMonth}
                      onChange={(e) => setLinkingMonth(e.target.value)}
                      style={{ width: '100%', padding: '8px', fontSize: '13px', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', color: 'var(--text-primary)', borderRadius: '4px' }}
                    >
                      {["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"].map(m => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                    </select>
                  </div>

                  <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end', marginTop: '8px' }}>
                    <button type="button" className="btn-secondary" onClick={() => setLinkingPayrollExpId(null)}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => {
                        handleUpdateCategorizedRow(linkingPayrollExpId, 'linkedPayrollCellId', `${linkingStaffId}_${linkingMonth}`);
                        handleUpdateCategorizedRow(linkingPayrollExpId, 'recipientType', 'staff');
                        handleUpdateCategorizedRow(linkingPayrollExpId, 'recipientId', linkingStaffId);
                        const member = staff.find(s => s.id === linkingStaffId);
                        if (member) {
                          handleUpdateCategorizedRow(linkingPayrollExpId, 'payee', member.fullName);
                        }
                        onShowToast("Statement row marked to link to payroll upon commit.", "success");
                        setLinkingPayrollExpId(null);
                      }}
                    >
                      Save Linkage
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Quick Add Vendor Modal */}
      {quickVendorRowId !== null && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.65)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 9999,
          animation: 'fadeIn 0.2s'
        }}>
          <form 
            onSubmit={async (e) => {
              e.preventDefault();
              if (!quickVendorName.trim()) return;
              try {
                const newVendorId = `vendor-${Date.now()}`;
                const newVendor = {
                  id: newVendorId,
                  name: quickVendorName.trim(),
                  category: quickVendorCategory,
                  contactEmail: '',
                  phone: '',
                  notes: 'Auto-registered from bank statement importer categorizer Desk.'
                };
                await saveVendor(newVendor);
                
                handleUpdateCategorizedRow(quickVendorRowId, 'recipientType', 'vendor');
                handleUpdateCategorizedRow(quickVendorRowId, 'recipientId', newVendorId);
                
                onShowToast(`Successfully registered vendor "${quickVendorName}"!`, "success");
                setQuickVendorRowId(null);
              } catch (err: any) {
                onShowToast(`Error registering vendor: ${err.message}`, "warning");
              }
            }}
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '12px',
              width: '90%',
              maxWidth: '450px',
              padding: '24px',
              boxShadow: 'var(--shadow-lg)',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '12px' }}>
              <div>
                <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--text-primary)' }}>Register New Vendor Partner</h3>
                <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Add this supplier to your database.</span>
              </div>
              <button type="button" onClick={() => setQuickVendorRowId(null)} style={{ border: 'none', background: 'none', color: 'var(--text-secondary)', cursor: 'pointer' }}>✕</button>
            </div>

            <div className="form-group">
              <label className="form-label">Vendor Company Name <span>*</span></label>
              <input type="text" className="form-input" value={quickVendorName} onChange={(e) => setQuickVendorName(e.target.value)} required />
            </div>

            <div className="form-group">
              <label className="form-label">Category <span>*</span></label>
              <select className="select-filter" value={quickVendorCategory} onChange={(e) => setQuickVendorCategory(e.target.value)} style={{ width: '100%', padding: '10px' }}>
                <option value="Software License">Software Licenses (Office, CRM, etc.)</option>
                <option value="Office Rental">Office Rentals & Landlords</option>
                <option value="Telecom">Telecom & Phone Systems</option>
                <option value="AI Service">AI Services (OpenAI, Anthropic)</option>
                <option value="Other">Other Vendors</option>
              </select>
            </div>

            <div style={{ display: 'flex', gap: '12px', borderTop: '1px solid var(--border-color)', paddingTop: '12px' }}>
              <button type="submit" className="btn-primary" style={{ flex: 1, justifyContent: 'center' }}>Register Vendor Partner</button>
              <button type="button" className="btn-secondary" style={{ flex: 1, justifyContent: 'center' }} onClick={() => setQuickVendorRowId(null)}>Cancel</button>
            </div>
          </form>
        </div>
      )}

      {/* Quick Add Nominal Modal */}
      {quickAddNominalOpen && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.5)',
          zIndex: 9999,
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          backdropFilter: 'blur(3px)'
        }}>
          <form 
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newNominalCodeId.trim() || !newNominalCodeName.trim()) {
                onShowToast("Please enter both nominal code and description name.", "warning");
                return;
              }
              const codeStr = `${newNominalCodeId.trim()} - ${newNominalCodeName.trim()}`;
              const exists = activeNominalCodes.some(c => c.id === newNominalCodeId.trim() || String(c.code || '').toLowerCase() === codeStr.toLowerCase());
              if (exists) {
                onShowToast("A nominal code with this key or description name already exists.", "warning");
                return;
              }
              try {
                await saveNominalCode({
                  id: newNominalCodeId.trim(),
                  code: codeStr,
                  type: newNominalType
                });
                onShowToast(`Added Nominal category: ${codeStr}`, "success");
                
                if (quickAddRowId) {
                  handleUpdateCategorizedRow(quickAddRowId, 'nominalCode', codeStr);
                }
                
                setQuickAddNominalOpen(false);
                setQuickAddRowId(null);
              } catch (err: any) {
                onShowToast(`Error: ${err.message}`, "warning");
              }
            }}
            className="detail-section"
            style={{ width: '400px', display: 'flex', flexDirection: 'column', gap: '12px', padding: '20px', borderRadius: 'var(--radius-lg)', boxShadow: 'var(--shadow-xl)', backgroundColor: 'var(--bg-primary)' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '10px' }}>
              <h3 style={{ fontSize: '13px', fontWeight: 700, margin: 0 }}>
                ➕ Quick Add Nominal Ledger Code
              </h3>
              <button type="button" onClick={() => { setQuickAddNominalOpen(false); setQuickAddRowId(null); }} style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '16px' }}>✕</button>
            </div>

            <div className="form-group">
              <label className="form-label">Nominal Code ID (Key) <span>*</span></label>
              <input type="text" className="form-input" placeholder="e.g. 505" value={newNominalCodeId} onChange={(e) => setNewNominalCodeId(e.target.value)} required />
            </div>

            <div className="form-group">
              <label className="form-label">Nominal Label / Name <span>*</span></label>
              <input type="text" className="form-input" placeholder="e.g. Health Insurance Overhead" value={newNominalCodeName} onChange={(e) => setNewNominalCodeName(e.target.value)} required />
            </div>

            <div className="form-group">
              <label className="form-label">Cost Classification Type <span>*</span></label>
              <select className="select-filter" value={newNominalType} onChange={(e) => setNewNominalType(e.target.value)} style={{ width: '100%', padding: '8px' }}>
                <option value="indirect">Indirect Cost (Overhead / G&A)</option>
                <option value="direct">Direct Cost (Salaries, Commission, Placements Cost)</option>
              </select>
            </div>

            <div style={{ display: 'flex', gap: '10px', marginTop: '12px', borderTop: '1px solid var(--border-color)', paddingTop: '12px' }}>
              <button type="submit" className="btn-primary" style={{ flex: 1, justifyContent: 'center' }}>Save & Select</button>
              <button type="button" className="btn-secondary" style={{ flex: 1, justifyContent: 'center' }} onClick={() => { setQuickAddNominalOpen(false); setQuickAddRowId(null); }}>Cancel</button>
            </div>
          </form>
        </div>
      )}

    </div>
  );
}
