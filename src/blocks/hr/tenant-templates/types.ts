import type { AppLocale } from '@/config/locale';

export interface TemplateRole {
  role: string;
  permissions: string[];
  editablePermissions?: string[];
  lockedPermissions?: string[];
}

export interface TenantTemplate {
  id: string;
  version: number;
  nameKey: string;
  descriptionKey: string;
  settings: { timezone: string; currency: string };
  roles: TemplateRole[];
}

export interface RolePolicy extends TemplateRole {
  editablePermissions: string[];
  lockedPermissions: string[];
  version: number;
  templateId?: string | null;
  templateVersion?: number | null;
}

export type OrganizationKind = 'department' | 'position' | 'group';
export interface OrganizationUnit {
  id: string;
  name: string;
  kind: OrganizationKind;
  nameTranslations?: Partial<Record<AppLocale, string>>;
  version: number;
  active: boolean;
}

export interface PersonOrganization {
  personId: string;
  departmentId: string | null;
  positionId: string | null;
  groupIds: string[];
  version: number;
}

export interface TemplateWorkspaceData {
  catalog: TenantTemplate[];
  company?: {
    id: string;
    name: string;
    uen: string;
    cpfNumber: string;
    version: number;
  };
  permissions?: string[];
  role?: string;
  organizationNameTranslations?: boolean;
  rolePolicies?: RolePolicy[];
  applications?: {
    id: string;
    templateId: string;
    templateVersion: number;
    createdAt: number;
  }[];
  organization?: {
    departments: {
      id: string;
      name: string;
      nameTranslations?: Partial<Record<AppLocale, string>>;
    }[];
    positions: {
      id: string;
      name: string;
      nameTranslations?: Partial<Record<AppLocale, string>>;
    }[];
    groups: {
      id: string;
      name: string;
      nameTranslations?: Partial<Record<AppLocale, string>>;
    }[];
    customRoles: { id: string; name: string }[];
  };
  organizationUnits?: OrganizationUnit[];
  people?: { id: string; fullName: string }[];
  profiles?: PersonOrganization[];
}

export interface TemplatePreview {
  template: TenantTemplate;
  rolesToCreate: string[];
  rolesPreserved: string[];
  companyVersion: number;
}

export interface TenantWrite {
  action: string;
  data: Record<string, unknown>;
}
