import { pageScope, pageSession } from '@/server/auth';
import PayrollWorkspace from '@/features/payroll/payroll-workspace';

export const instant = false;

const home: Record<string, string> = { OWNER: '/proprietaire', ACCOUNTANT: '/comptabilite', GENERAL_MANAGER: '/direction' };

export default async function SalariesPage() {
  const session = await pageSession();
  await pageScope('payroll.view');
  return <PayrollWorkspace backHref={home[session.user.role?.code ?? ''] ?? '/pilotage'} />;
}
