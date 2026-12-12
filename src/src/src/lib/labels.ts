export type Lang = "ar" | "en";
type Entry = [string, string];

// Display labels for stored enum keys, so raw database values (draft, civil_dispute, company…) never reach the UI.
// Single source for every module, including reports. Unknown keys fall back to a readable form of the key.
const D: Record<string, Record<string, Entry>> = {
  contractStatus: {
    draft: ["مسودة", "Draft"],
    in_review: ["قيد المراجعة", "In review"],
    approved: ["معتمد", "Approved"],
    signed: ["موقّع", "Signed"],
    active: ["ساري", "Active"],
    expired: ["منتهٍ", "Expired"],
    terminated: ["مفسوخ", "Terminated"],
    archived: ["مؤرشف", "Archived"],
  },
  matterStatus: {
    open: ["مفتوحة", "Open"],
    pending: ["معلّقة", "Pending"],
    on_hold: ["موقوفة", "On hold"],
    closed: ["مغلقة", "Closed"],
    archived: ["مؤرشفة", "Archived"],
  },
  contractType: {
    service: ["خدمات", "Service"],
    employment: ["عمل", "Employment"],
    supply: ["توريد", "Supply"],
    lease: ["إيجار", "Lease"],
    other: ["أخرى", "Other"],
  },
  matterType: {
    general: ["عام", "General"],
    litigation: ["تقاضي", "Litigation"],
    commercial_dispute: ["نزاع تجاري", "Commercial dispute"],
    civil_dispute: ["نزاع مدني", "Civil dispute"],
    other: ["أخرى", "Other"],
  },
  requestStatus: {
    submitted: ["مُقدَّم", "Submitted"],
    under_review: ["قيد المراجعة", "Under review"],
    awaiting_information: ["بانتظار معلومات", "Awaiting information"],
    pending_approval: ["بانتظار الاعتماد", "Pending approval"],
    approved: ["معتمد", "Approved"],
    rejected: ["مرفوض", "Rejected"],
    completed: ["مكتمل", "Completed"],
    cancelled: ["ملغى", "Cancelled"],
  },
  requestType: {
    legal_opinion: ["رأي قانوني", "Legal opinion"],
    contract_review: ["مراجعة عقد", "Contract review"],
    litigation_support: ["دعم التقاضي", "Litigation support"],
    regulatory_query: ["استفسار تنظيمي", "Regulatory query"],
    policy_review: ["مراجعة سياسة", "Policy review"],
    investigation_referral: ["إحالة للتحقيق", "Investigation referral"],
    other: ["أخرى", "Other"],
  },
  priority: {
    low: ["منخفضة", "Low"],
    normal: ["عادية", "Normal"],
    high: ["عالية", "High"],
    urgent: ["عاجلة", "Urgent"],
    critical: ["حرجة", "Critical"],
  },
  obligationStatus: {
    open: ["مفتوح", "Open"],
    in_progress: ["قيد التنفيذ", "In progress"],
    completed: ["مكتمل", "Completed"],
    cancelled: ["ملغى", "Cancelled"],
  },
  obligationType: {
    contractual: ["تعاقدي", "Contractual"],
    regulatory: ["تنظيمي", "Regulatory"],
    filing: ["إيداع أو تقديم", "Filing"],
    policy: ["سياسة داخلية", "Policy"],
    renewal: ["تجديد", "Renewal"],
    other: ["أخرى", "Other"],
  },
  investigationStatus: {
    reported: ["تم الإبلاغ", "Reported"],
    under_review: ["قيد المراجعة", "Under review"],
    investigation_open: ["التحقيق مفتوح", "Investigation open"],
    awaiting_evidence: ["بانتظار الأدلة", "Awaiting evidence"],
    legal_review: ["مراجعة قانونية", "Legal review"],
    decision_pending: ["بانتظار القرار", "Decision pending"],
    appeal_pending: ["تظلم قائم", "Appeal pending"],
    closed: ["مغلق", "Closed"],
    archived: ["مؤرشف", "Archived"],
  },
  entityStatus: {
    active: ["نشط", "Active"],
    inactive: ["غير نشط", "Inactive"],
    dissolved: ["مُصفّى", "Dissolved"],
  },
  entityType: {
    company: ["شركة", "Company"],
    branch: ["فرع", "Branch"],
    subsidiary: ["شركة تابعة", "Subsidiary"],
    holding: ["شركة قابضة", "Holding company"],
    partnership: ["شراكة", "Partnership"],
    other: ["أخرى", "Other"],
  },
  classification: {
    public: ["عام", "Public"],
    internal: ["داخلي", "Internal"],
    confidential: ["سري", "Confidential"],
    restricted: ["مقيّد", "Restricted"],
    highly_restricted: ["شديد التقييد", "Highly restricted"],
  },
  expiry: {
    overdue: ["تجاوزت تاريخ الانتهاء", "Past end date"],
    d30: ["خلال 30 يوماً", "Within 30 days"],
    d60: ["بعد 31 – 60 يوماً", "31 – 60 days"],
    d90: ["بعد 61 – 90 يوماً", "61 – 90 days"],
  },
};

export function tl(domain: string, key: string | null | undefined, lang: Lang): string {
  if (!key) return "—";
  const hit = D[domain]?.[key];
  if (hit) return hit[lang === "ar" ? 0 : 1];
  const plain = key.replace(/_/g, " ");
  return lang === "en" ? plain.charAt(0).toUpperCase() + plain.slice(1) : plain;
}

export function fileKind(mime: string | null | undefined, lang: Lang): string {
  const m = (mime || "").toLowerCase();
  if (!m) return "—";
  if (m === "application/pdf") return "PDF";
  if (m === "application/msword") return "Word (DOC)";
  if (m.includes("wordprocessingml")) return "Word";
  if (m === "application/vnd.ms-excel" || m.includes("spreadsheetml")) return "Excel";
  if (m === "application/vnd.ms-powerpoint" || m.includes("presentationml")) return "PowerPoint";
  if (m === "image/jpeg") return "JPEG";
  if (m === "image/png") return "PNG";
  if (m === "text/plain") return lang === "ar" ? "نص" : "Text";
  return m;
}
