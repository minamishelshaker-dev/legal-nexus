export type Lang = "ar" | "en";
type Entry = [string, string];

// Display labels for stored enum keys, so raw database values (draft, civil_dispute, company…) never reach the UI.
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
