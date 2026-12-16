import { loadBooking, loadLesson, loadOrders } from '@/modules/booking/lib/data';
import { courtBookingId, lessonBookingId } from '@/modules/booking/lib/logic';
import { loadMySignups } from '@/modules/events/lib/data';
import { loadClassSessions, loadTemplates } from '@/lib/svc-data';
import { loadEnrolled } from '@/lib/enrolments';
import { addDays } from '@/lib/svc-types';
import { requestTime } from '@/lib/request-time';
import type { Activity } from '@/lib/agenda';
import { HomeAgenda } from './home-agenda';

export async function FamilyAgenda({ start, members, events, classes, commerce, lesson }: {
  start: string; members: {id:string; name:string}[]; events: boolean; classes: boolean; commerce: boolean; lesson: string;
}) {
  const [orders, signups, sessions, templates] = await Promise.all([
    commerce ? loadOrders() : null,
    events ? loadMySignups('upcoming') : null,
    classes && members.length ? loadClassSessions(start, addDays(start, 6)) : null,
    classes && members.length ? loadTemplates() : null,
  ]);
  const items: Activity[] = [];
  const paid = orders?.ok ? orders.data.items.filter(o => (o.status === 'paid' || o.status === 'partially_refunded') && (courtBookingId(o) || lessonBookingId(o))) : [];
  const upcoming = (sessions?.items ?? []).filter(s => Date.parse(s.endsAt) > requestTime());
  const [enrolled, bookings] = await Promise.all([
    loadEnrolled(upcoming, members.map(m => m.id)),
    Promise.all(paid.slice(0,10).map(async order => {
      const court = courtBookingId(order);
      const booking = court ? await loadBooking(court) : await loadLesson(lessonBookingId(order)!);
      return { order, court, booking };
    })),
  ]);
  for (const {order,court,booking} of bookings) {
    if (!booking.ok || booking.data.status !== 'confirmed' || !booking.data.startAt) continue;
    items.push({at:booking.data.startAt,label:order.lines[0].title,detail:order.lines[0].subtitle ?? order.orderNo,kind:court ? 'court':'coach',href:`/orders/${order.id}`});
  }
  for (const s of upcoming) for (const member of members) {
    if (enrolled.enrolled.includes(`${s.id}:${member.id}`)) {
      items.push({at:s.startsAt,label:templates?.items.find(t=>t.id===s.templateId)?.name ?? lesson,detail:member.name,kind:'coach',href:`/services/classes/${s.templateId}`});
    }
  }
  if (signups?.ok) for (const {event,status,memberId} of signups.data.items) {
    if (status !== 'confirmed' || event.hidden || event.status !== 'published') continue;
    items.push({at:event.startsAt,label:event.title,detail:[members.find(m=>m.id===memberId)?.name,event.venue?.name].filter(Boolean).join(' · '),kind:'event',href:'/me/signups'});
  }
  const incomplete = Boolean(orders && !orders.ok || signups && !signups.ok || sessions?.error || enrolled.incomplete || paid.length > 10 || bookings.some(b=>!b.booking.ok) || orders?.ok && orders.data.nextCursor);
  return <HomeAgenda start={start} items={items} personal classes={classes} events={events} incomplete={incomplete}/>;
}
