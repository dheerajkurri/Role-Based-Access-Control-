export const COMPANY = "Myth Solution Pvt Ltd";

export const ROLE_LABEL = {
  admin: "Admin",
  manager: "Manager",
  employee: "Employee",
  auditor: "Auditor",
  external: "External Viewer",
};

export const DOC_ROLES = ["admin", "manager", "employee", "external"];
export const AUDIT_ROLES = ["admin", "auditor"];

export const ROLE_INFO = {
  admin: {
    description: "Full control of users, documents, logs and alerts.",
    actions: ["Create users and assign roles", "Upload and open every document",
              "Review the audit log and alerts", "Verify audit log integrity"],
  },
  manager: {
    description: "Manage your team's documents up to Confidential.",
    actions: ["Upload documents", "Open Public, Internal and Confidential documents"],
  },
  employee: {
    description: "Open the documents available to your role.",
    actions: ["Open Public and Internal documents"],
  },
  auditor: {
    description: "Read-only access to the evidence trail.",
    actions: ["Review the audit log", "Verify audit log integrity", "Review security alerts"],
  },
  external: {
    description: "Read-only access to documents shared with you.",
    actions: ["Open documents shared with you (until they expire)"],
  },
};

export const LEVELS = [
  ["public", "Public"],
  ["internal", "Internal"],
  ["confidential", "Confidential"],
  ["restricted", "Restricted"],
];
export const LEVEL_LABEL = Object.fromEntries(LEVELS);
export const DEPARTMENTS = ["Finance", "HR", "IT", "Operations", "Sales", "Legal"];

export function formatTime(iso) {
  return new Date(iso).toLocaleString(undefined, {
    day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit",
  });
}

export function formatDate(iso) {
  return new Date(iso).toLocaleDateString(undefined, {
    day: "2-digit", month: "short", year: "numeric",
  });
}