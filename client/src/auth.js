// TEMPORARY: demo accounts for building the UI only.
// Real login will be checked by the Django backend later.
const DEMO_USERS = [
  { email: "admin@demo.com", password: "Admin@123", role: "admin" },
  { email: "manager@demo.com", password: "Manager@123", role: "manager" },
  { email: "employee@demo.com", password: "Employee@123", role: "employee" },
  { email: "auditor@demo.com", password: "Auditor@123", role: "auditor" },
  { email: "external@demo.com", password: "External@123", role: "external" },
];

export function login(email, password) {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      const user = DEMO_USERS.find(
        (u) => u.email === email.trim().toLowerCase() && u.password === password
      );
      if (!user) reject(new Error("Incorrect email or password"));
      else resolve({ email: user.email, role: user.role });
    }, 500); // small delay to mimic a real request
  });
}