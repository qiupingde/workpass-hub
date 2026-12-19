export interface LoginCompany {
  id: string;
  name: string;
  code: string;
}

export interface CompanyMemory {
  companies: LoginCompany[];
  selectedId: string;
}

const memoryKey = 'workpass.employee.companies.v1';
const empty = (): CompanyMemory => ({ companies: [], selectedId: '' });

/** This origin-scoped preference contains company labels only, never credentials. */
export function parseCompanyMemory(raw: string | null): CompanyMemory {
  if (!raw || raw.length > 20_000) return empty();
  try {
    const value = JSON.parse(raw);
    if (!value || !Array.isArray(value.companies)) return empty();
    const companies: LoginCompany[] = [];
    for (const item of value.companies.slice(0, 10)) {
      if (
        !item ||
        typeof item.id !== 'string' ||
        !item.id ||
        item.id.length > 100 ||
        typeof item.name !== 'string' ||
        !item.name ||
        item.name.length > 300 ||
        typeof item.code !== 'string' ||
        item.code.length > 100 ||
        companies.some((company) => company.id === item.id)
      )
        continue;
      companies.push({ id: item.id, name: item.name, code: item.code });
    }
    return {
      companies,
      selectedId: companies.some((company) => company.id === value.selectedId)
        ? value.selectedId
        : '',
    };
  } catch {
    return empty();
  }
}

export function readCompanyMemory(): CompanyMemory {
  try {
    return parseCompanyMemory(window.localStorage.getItem(memoryKey));
  } catch {
    return empty();
  }
}

export function rememberLoginCompany(company: LoginCompany, remember: boolean) {
  try {
    const previous = readCompanyMemory();
    const rest = previous.companies.filter((item) => item.id !== company.id);
    const companies = remember
      ? [
          { id: company.id, name: company.name, code: company.code },
          ...rest,
        ].slice(0, 10)
      : rest;
    window.localStorage.setItem(
      memoryKey,
      JSON.stringify({ companies, selectedId: remember ? company.id : '' })
    );
  } catch {
    // Unavailable browser storage must not prevent a successful sign-in.
  }
}
