import { Role } from '@prisma/client';

export const ROLES = Role;
export const ADMIN_ONLY: Role[] = [Role.SUPER_ADMIN];
export const SELLER_ONLY: Role[] = [Role.SELLER];
export const SELLER_OR_ADMIN: Role[] = [Role.SELLER, Role.SUPER_ADMIN];
export const BUYER_ONLY: Role[] = [Role.BUYER];
export const ANY_USER: Role[] = [Role.SUPER_ADMIN, Role.SELLER, Role.BUYER];
