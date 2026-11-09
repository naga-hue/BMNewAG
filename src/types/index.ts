export interface BankAccount {
  id: string;
  bankName: string;
  accountName: string;
  accountNumber?: string;
  sortCode?: string;
  currency: string;
}

export interface Company {
  id: string;
  name: string;
  departments?: string[];
  bankAccounts?: BankAccount[];
  recruitlyApiKey?: string;
  dialpadApiKey?: string;
}

export interface DepartmentAllocation {
  department: string;
  amount: number;
  type?: 'fixed' | 'percentage';
  companyId?: string;
  includeSales?: boolean;
}

export interface Staff {
  id: string;
  name?: string;
  fullName: string;
  companyId: string;
  department?: string;
  status?: string;
  role?: string;
  payrollPolicyId?: string;
  allocatedCompanyIds?: string[];
  departmentAllocations?: DepartmentAllocation[];
  allocationMode?: string;
  qandleEmail?: string;
  dialpadEmail?: string;
  recruitlyEmail?: string;
}

export interface Expense {
  id: string;
  date: string;
  plMonth: string;
  payee: string;
  nominalCode: string;
  amount: number;
  currency: string;
  taxRate?: number;
  description?: string;
  invoiceUrl?: string;
  recipientType?: string;
  recipientId?: string;
  allocationType?: string;
  allocationTarget?: string | string[];
  allocationMode?: string;
  manualAllocationShares?: Record<string, number>;
  linkedPlacementId?: string | null;
  bankCompanyId?: string;
  bankAccountId?: string;
  bankAccountRef?: string;
  linkedPayrollCellId?: string | null;
}

export interface Placement {
  id: string;
  placementId: string;
  candidateName: string;
  clientCompany: string;
  netScoreValue: number;
  clientPaymentStatus: string;
  clientPaidDate?: string;
  status?: string;
}

export interface Vendor {
  id: string;
  name: string;
  category: string;
}

export interface NominalCode {
  id: string;
  code: string;
  type?: string;
  includeInOverheads?: boolean;
}

export interface PayrollRecord {
  id: string;
  staffId: string;
  month: string;
  isReconciled: boolean;
  basicSalary: number;
  commission: number;
  employerNi: number;
  employerPension: number;
  employeeTaxNic: number;
  employeePension: number;
  notes?: string;
  linkedExpenseId?: string;
  invoicesSubmitted?: boolean;
  invoicesSubmittedAt?: string;
  reimbursements?: number;
  bonus?: number;
  bonusCurrency?: string;
  bonusAmountEntered?: number;
  reimbursementsCurrency?: string;
  reimbursementsAmountEntered?: number;
  reimbursementNominalCode?: string;
  reimbursementAllocation?: 'company' | 'department' | 'staff';
  reimbursementDepartment?: string;
  reimbursementItems?: ReimbursementItem[];
  splitFromTotalPaid?: boolean;
  totalPaidAmount?: number;
}

export interface ReimbursementItem {
  id: string;
  description: string;
  amount: number | string;
  currency: string;
  nominalCode: string;
  allocation: 'company' | 'department' | 'staff';
  department?: string;
}

export interface CrmClientCompany {
  id: string;
  name: string;
  regNumber: string;
  address: string;
  contactName: string;
  contactEmail: string;
  accountsContactName: string;
  accountsContactEmail: string;
  phone: string;
  notes?: string;
}

export interface CrmCandidate {
  id: string;
  name: string;
  email: string;
  phone: string;
  jobTitle?: string;
  skills?: string;
  cvUrl?: string;
  cvName?: string;
  notes?: string;
}

export type ToolCostBasis = 'per_seat' | 'per_company' | 'per_department' | 'fixed_total';
export type ToolSplitMethod = 'equal' | 'pro_rata_headcount';

export interface DepartmentTool {
  id: string;
  name: string; // e.g. "Dialpad", "Recruitly CRM", "LinkedIn Recruiter"
  department: string; // primary department or "all"
  departments?: string[]; // multiple selected departments, e.g. ["Civils", "Rail"] or ["all"]
  companyId?: string; // primary company ID or "all"
  companyIds?: string[]; // multiple selected company IDs or ["all"]
  costBasis?: ToolCostBasis; // 'per_seat' | 'per_company' | 'per_department' | 'fixed_total'
  splitMethod?: ToolSplitMethod; // 'equal' | 'pro_rata_headcount'
  licenseCostPerSeat: number; // cost per seat or unit cost per company/dept/total
  currency: string; // 'GBP', 'USD', 'ZAR', etc.
  billingFrequency: 'monthly' | 'annual';
  contractStartDate?: string; // e.g. "2026-01-01"
  renewalDate?: string; // e.g. "2026-12-31"
  baselineCommittedSeats: number; // baseline committed seats
  isBaselineOverridden?: boolean; // whether baseline seats were manually overridden
  manualCommittedSeatsOverride?: Record<string, number>;
  monthlyCostOverrides?: Record<string, number>; // manual month-by-month cost override (£0 to pause/remove, or custom amount)
  vendorName?: string;
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
}

