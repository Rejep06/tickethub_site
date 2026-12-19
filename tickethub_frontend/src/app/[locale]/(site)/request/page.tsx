import { RequestForm } from '@/features/requests/request-form';
export const metadata = { title: 'Подбор билетов / Ticket request', robots: { index: false, follow: false } };
export default async function Page({ searchParams }: { searchParams: Promise<{ event?: string }> }) {
    const { event } = await searchParams;
    return <RequestForm key={event || 'custom'} />;
}
