export type RoleKey = "student" | "coordinator" | "supervisor" | "dean" | "admin";

/** `about`: one line on the settings page of the coordinator. */
export type NavItem = { label: string; section: string; about?: string };
export type NavGroup = { group: string; items: NavItem[] };

export type RoleConfig = {
  key: RoleKey;
  title: string;
  userName: string;
  userLabel: string;
  initials: string;
  base: string;
  nav: NavGroup[];
};

// Except for the administrator, each group is one line in the menu and its pages are the tabs at the top (SubTabs).
export const ROLES: Record<RoleKey, RoleConfig> = {
  student: {
    key: "student",
    title: "Student Intern",
    userName: "Trisha Talamillo",
    userLabel: "Student Intern",
    initials: "TT",
    base: "/student",
    nav: [
      { group: "Dashboard", items: [{ label: "Dashboard", section: "" }] },
      { group: "Skills", items: [{ label: "Skills", section: "competencies" }] },
      {
        group: "Companies",
        items: [
          { label: "Suggestions", section: "recommendations" },
          { label: "Openings", section: "opportunities" },
          { label: "Map", section: "map" },
        ],
      },
      { group: "My internship", items: [{ label: "My internship", section: "internship" }] },
      { group: "Requirements", items: [{ label: "Requirements", section: "requirements" }] },
    ],
  },
  coordinator: {
    key: "coordinator",
    title: "Practicum Coordinator",
    userName: "Angeli Pancho",
    userLabel: "Practicum Coordinator",
    initials: "AP",
    base: "/coordinator",
    nav: [
      { group: "Dashboard", items: [{ label: "Dashboard", section: "" }] },
      {
        group: "Students",
        items: [
          { label: "All students", section: "students" },
          { label: "Requirements", section: "requirements" },
          { label: "Import from Excel", section: "student-import" },
        ],
      },
      {
        group: "Companies",
        items: [
          { label: "All companies", section: "hosts" },
          { label: "Agreements", section: "moa" },
          { label: "Openings", section: "opportunities" },
          { label: "Map", section: "map" },
        ],
      },
      {
        group: "Placement",
        items: [
          { label: "AI suggestions", section: "recommendations" },
          { label: "To approve", section: "approvals" },
          { label: "Final list", section: "placement-list" },
          { label: "Sent to the Dean", section: "dean-approvals" },
        ],
      },
      {
        group: "Monitoring",
        items: [
          { label: "Hours", section: "progress" },
          { label: "Evaluations", section: "evaluations" },
        ],
      },
      { group: "Reports", items: [{ label: "Reports", section: "analytics" }] },
      {
        group: "Settings",
        items: [
          { label: "All settings", section: "all-settings" },
          {
            label: "Monitoring Settings",
            section: "monitoring-settings",
            about: "Reports, health checks and alerts",
          },
          {
            label: "Programs & Curriculum",
            section: "programs",
            about: "Required hours and skills",
          },
          { label: "Academic Terms", section: "terms", about: "Semesters and their dates" },
          { label: "User Accounts", section: "users", about: "Add people and manage access" },
          { label: "Roles & Permissions", section: "roles", about: "What each role can do" },
          {
            label: "AI Matching Model",
            section: "ai-model",
            about: "How well the AI suggests companies",
          },
          { label: "Chat Availability", section: "chat-settings", about: "When people can chat" },
          { label: "Backup & Recovery", section: "backup", about: "Save and restore data" },
          { label: "System Settings", section: "settings", about: "General system options" },
        ],
      },
    ],
  },
  supervisor: {
    key: "supervisor",
    title: "Host Establishment Supervisor",
    userName: "Rico Fernandez",
    userLabel: "Host Supervisor · DataCore Solutions Inc.",
    initials: "RF",
    base: "/supervisor",
    nav: [
      { group: "Dashboard", items: [{ label: "Dashboard", section: "" }] },
      { group: "Interns", items: [{ label: "Interns", section: "interns" }] },
      { group: "Hours", items: [{ label: "Hours", section: "attendance" }] },
      { group: "Evaluations", items: [{ label: "Evaluations", section: "evaluations" }] },
      {
        group: "Company",
        items: [
          { label: "Profile", section: "company" },
          { label: "Openings", section: "opportunities" },
          { label: "Agreements", section: "moa" },
        ],
      },
    ],
  },
  dean: {
    key: "dean",
    title: "Program Chair / Dean",
    userName: "Dr. R. Villanueva",
    userLabel: "Dean, College of Computing Education",
    initials: "RV",
    base: "/dean",
    nav: [
      { group: "Dashboard", items: [{ label: "Dashboard", section: "" }] },
      {
        group: "Approvals",
        items: [
          { label: "To approve", section: "approvals" },
          { label: "Final lists", section: "placement-lists" },
        ],
      },
      {
        group: "Programs",
        items: [
          { label: "Performance", section: "performance" },
          { label: "Distance", section: "equity" },
        ],
      },
      { group: "Companies", items: [{ label: "Companies", section: "hosts" }] },
      {
        group: "Reports",
        items: [
          { label: "Overview", section: "analytics" },
          { label: "Accreditation", section: "accreditation" },
          { label: "Export data", section: "export" },
          { label: "Audit trail", section: "audit" },
        ],
      },
    ],
  },
  admin: {
    key: "admin",
    title: "System Administrator",
    userName: "System Administrator",
    userLabel: "System Administrator",
    initials: "SA",
    base: "/admin",
    nav: [
      { group: "Dashboard", items: [{ label: "Dashboard", section: "" }] },
      {
        group: "User Management",
        items: [
          { label: "Students", section: "students" },
          { label: "User Accounts", section: "users" },
          { label: "Roles & Permissions", section: "roles" },
          { label: "Student Import", section: "student-import" },
        ],
      },
      {
        group: "Internship Management",
        items: [
          { label: "Host Establishments", section: "hosts" },
          { label: "Opportunities", section: "opportunities" },
          { label: "Agreements (MOA)", section: "moa" },
          { label: "Final Placement Lists", section: "placement-lists" },
        ],
      },
      {
        group: "Academic Management",
        items: [
          { label: "Programs & Curriculum", section: "programs" },
          { label: "Monitoring Settings", section: "monitoring-settings" },
          { label: "Academic Terms", section: "terms" },
        ],
      },
      {
        group: "Communication & Alerts",
        items: [
          { label: "Chat Availability", section: "chat-settings" },
          { label: "Notifications", section: "notifications" },
        ],
      },
      {
        group: "System Administration",
        items: [
          { label: "Audit Trail", section: "audit" },
          { label: "Backup & Recovery", section: "backup" },
          { label: "System Settings", section: "settings" },
        ],
      },
    ],
  },
};

export const ROLE_ORDER: RoleKey[] = ["student", "coordinator", "supervisor", "dean", "admin"];
