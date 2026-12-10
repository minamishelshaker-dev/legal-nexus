import type { ModuleKey } from "@/lib/access";

export type NavItem = { key: ModuleKey | "home"; href: string; icon: string; ar: string; en: string };
export type NavGroup = { ar: string; en: string; items: NavItem[] };

// Single source of truth for the sidebar. Add a module here and it appears for the roles allowed by lib/access.ts.
export const NAV_GROUPS: NavGroup[] = [
  {
    ar: "نظرة عامة",
    en: "Overview",
    items: [
      { key: "home", href: "/workspace", icon: "home", ar: "لوحة التحكم", en: "Dashboard" },
      { key: "reports", href: "/workspace/reports", icon: "chart", ar: "التقارير والتحليلات", en: "Reports & analytics" },
    ],
  },
  {
    ar: "التواصل والبحث",
    en: "Collaboration",
    items: [
      { key: "chat", href: "/workspace/chat", icon: "chat", ar: "المحادثات", en: "Chat" },
      { key: "calendar", href: "/workspace/calendar", icon: "calendar", ar: "تقويم المواعيد", en: "Calendar" },
      { key: "search", href: "/workspace/search", icon: "filter", ar: "البحث المتقدّم", en: "Advanced search" },
    ],
  },
  {
    ar: "العمليات القانونية",
    en: "Legal operations",
    items: [
      { key: "requests", href: "/workspace/requests", icon: "inbox", ar: "الطلبات القانونية", en: "Legal requests" },
      { key: "contracts", href: "/workspace/contracts", icon: "contract", ar: "العقود", en: "Contracts" },
      { key: "templates", href: "/workspace/templates", icon: "template", ar: "القوالب والبنود", en: "Templates & clauses" },
      { key: "matters", href: "/workspace/matters", icon: "scale", ar: "القضايا والمنازعات", en: "Matters" },
      { key: "spend", href: "/workspace/spend", icon: "coins", ar: "الإنفاق والمحامون الخارجيون", en: "Spend & outside counsel" },
      { key: "investigations", href: "/workspace/investigations", icon: "shield", ar: "التحقيقات الإدارية", en: "Investigations" },
    ],
  },
  {
    ar: "الموارد البشرية",
    en: "People",
    items: [{ key: "people", href: "/workspace/people", icon: "badge", ar: "الموظفون", en: "Employees" }],
  },
  {
    ar: "الحوكمة والمعرفة",
    en: "Governance",
    items: [
      { key: "governance", href: "/workspace/governance", icon: "building", ar: "الكيانات والحوكمة", en: "Entities & governance" },
      { key: "documents", href: "/workspace/documents", icon: "folder", ar: "المستندات", en: "Documents" },
      { key: "obligations", href: "/workspace/obligations", icon: "clock", ar: "الالتزامات والمواعيد", en: "Obligations" },
      { key: "organization", href: "/workspace/organization", icon: "users", ar: "المؤسسة والهيكل", en: "Organization" },
      { key: "members", href: "/workspace/members", icon: "users", ar: "الأعضاء والصلاحيات", en: "Members & access" },
    ],
  },
];
