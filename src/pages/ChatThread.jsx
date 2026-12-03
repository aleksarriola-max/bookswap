import HandoffQR from '../components/HandoffQR';
import { isBlocked } from '../store';
import { useStoreVersion, runAction } from '../lib/cloud';
import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  ArrowLeft, Send, CheckCircle, XCircle, QrCode, CalendarDays, MapPin,
} from 'lucide-react';
import {
  getRequests, getMessagesForRequest, sendMessage, updateRequestStatus,
  SLOT_LABELS, MEETUP_SPOTS,
} from '../store';
import { acceptRequest, offerAvailability, confirmMeetup } from '../lib/trackedActions';
import Confetti from '../components/Confetti';
import MeetupPlaces from '../components/MeetupPlaces';
import Sheet from '../components/Sheet';

function timeAgo(ts) {
  const mins = Math.floor((Date.now() - ts) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

// ── Availability picker ───────────────────────────────────────────────────────
function AvailabilityPicker({ onSend, onClose }) {
  const [selected, setSelected] = useState([]);
  const [busy, setBusy] = useState(false);
  const toggle = id => setSelected(s => (s.includes(id) ? s.filter(x => x !== id) : [...s, id]));
  return <Sheet title="When are you free?" onClose={onClose} footer={<button disabled={!selected.length || busy} onClick={async () => { setBusy(true); const ok = await onSend(selected); setBusy(false); if (ok) onClose(); }} className="btn-primary w-full">{busy ? 'Sharing…' : `Share ${selected.length || ''} time${selected.length === 1 ? '' : 's'}`}</button>}>
    <p className="text-sm text-ink-600 mb-3">Pick every slot that works. The owner chooses one.</p>
    <div className="grid grid-cols-2 gap-2">{SLOT_LABELS.map(slot => <button key={slot.id} className="chip justify-start py-2.5" aria-pressed={selected.includes(slot.id)} onClick={() => toggle(slot.id)}>{slot.label}</button>)}</div>
  </Sheet>;
}

// ── Slot confirmation ─────────────────────────────────────────────────────────
function SlotConfirm({ slots, onConfirm, onClose, user }) {
  const [chosenSlot, setChosenSlot] = useState('');
  const [chosenSpot, setChosenSpot] = useState(MEETUP_SPOTS[0]);
  const [busy, setBusy] = useState(false);
  return <Sheet title="Confirm the meetup" onClose={onClose} footer={<button disabled={!chosenSlot || busy} onClick={async () => { setBusy(true); const ok = await onConfirm(chosenSlot, chosenSpot); setBusy(false); if (ok) onClose(); }} className="btn-primary w-full">{busy ? 'Confirming…' : 'Confirm meetup'}</button>}>
    <div className="space-y-5">
      <fieldset><legend className="label">Time</legend><div className="grid grid-cols-2 gap-2">{SLOT_LABELS.filter(slot => slots.includes(slot.id)).map(slot => <button key={slot.id} className="chip justify-start py-2.5" aria-pressed={chosenSlot === slot.id} onClick={() => setChosenSlot(slot.id)}>{slot.label}</button>)}</div></fieldset>
      <fieldset className="space-y-2"><legend className="label flex items-center gap-1"><MapPin className="w-3.5 h-3.5" />Public meetup spot</legend>
        <MeetupPlaces user={user} onSelect={setChosenSpot} />
        <div className="space-y-1.5">{MEETUP_SPOTS.map(spot => <button key={spot} className="chip w-full justify-start py-2.5" aria-pressed={chosenSpot === spot} onClick={() => setChosenSpot(spot)}>{spot}</button>)}</div>
        <p className="hint">Selected: {chosenSpot}</p>
      </fieldset>
    </div>
  </Sheet>;
}

// ── Main ChatThread ───────────────────────────────────────────────────────────
export default function ChatThread({ user }) {
  const dataVersion = useStoreVersion();
  const { id: requestId } = useParams();
  const navigate = useNavigate();
  const [request, setRequest] = useState(null);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [showAvail, setShowAvail] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [showQR, setShowQR] = useState(false);
  const [showConfetti, setShowConfetti] = useState(false);
  const [sending, setSending] = useState(false);
  const bottomRef = useRef(null);

  const load = () => {
    const req = getRequests().find((r) => r.id === requestId);
    setRequest(req || null);
    setMessages(getMessagesForRequest(requestId));
  };

  useEffect(() => { load(); }, [requestId, dataVersion]);
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  if (!request) return <div className="flex-1 grid place-items-center p-6 text-center"><div className="space-y-3"><p className="text-ink-700">This conversation isn’t available.</p><Link to="/messages" className="btn-primary">Back to messages</Link></div></div>;

  const isOwner = request.ownerId === user.id;
  const blocked = isBlocked(isOwner ? request.requesterId : request.ownerId);
  const isClosed = ['declined','done'].includes(request.status) || blocked;

  const handleSend = async (e) => {
    e.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    await runAction(async () => {
      await sendMessage({ requestId, senderId: user.id, senderName: user.name, text: text.trim() });
      setText(''); load();
    });
    setSending(false);
  };
  const handleSendAvailability = slots => runAction(async () => {
    await offerAvailability(request, slots);
    const labels = slots.map(id => SLOT_LABELS.find(s => s.id === id)?.label).join(', ');
    await sendMessage({ requestId, senderId: user.id, senderName: user.name, text: '📅 I am free: ' + labels });
    load(); return true;
  });
  const handleConfirmSlot = (slot, spot) => runAction(async () => {
    await confirmMeetup(request, slot, spot);
    const label = SLOT_LABELS.find(s => s.id === slot)?.label;
    await sendMessage({ requestId, senderId: user.id, senderName: user.name, text: '✅ Confirmed: ' + label + ' at ' + spot });
    load(); return true;
  });
  const handleAccept = () => runAction(async () => { await acceptRequest(request); load(); });
  const handleDecline = () => runAction(async () => { await updateRequestStatus(requestId, 'declined'); load(); });

  const hasAvailability = request.offeredSlots && request.offeredSlots.length > 0;
  const isConfirmed = !!(request.confirmedSlot && request.confirmedSpot);

  const other = isOwner ? request.requesterName : 'the owner';
  const scheduleAction = !isOwner ? () => setShowAvail(true) : hasAvailability ? () => setShowConfirm(true) : null;
  return <div className="flex-1 min-h-0 flex flex-col relative">
    {showConfetti && <Confetti onDone={() => setShowConfetti(false)} />}
    {showAvail && <AvailabilityPicker onSend={handleSendAvailability} onClose={() => setShowAvail(false)} />}
    {showConfirm && hasAvailability && <SlotConfirm user={user} slots={request.offeredSlots} onConfirm={handleConfirmSlot} onClose={() => setShowConfirm(false)} />}
    {showQR && <HandoffQR request={request} onClose={() => setShowQR(false)} />}

    <header className="shrink-0 px-3 md:px-8 py-2.5 flex items-center gap-2 border-b border-paper-200 bg-ivory/95 backdrop-blur">
      <button onClick={() => navigate('/messages')} className="btn-icon" aria-label="Back to messages"><ArrowLeft className="w-5 h-5" /></button>
      <div className="flex-1 min-w-0">
        <p className="display font-semibold text-ink-900 truncate">{request.bookTitle}</p>
        <p className="text-xs text-paper-700 truncate">with {other} · {request.exchangeMode === 'sale' ? `$${Number(request.askPrice || 0).toFixed(2)} asking` : 'swap'}</p>
      </div>
      <Link to={`/book/${request.bookId}`} className="btn-ghost text-sm">View book</Link>
    </header>

    <div className="shrink-0 px-4 md:px-8 py-2.5 border-b border-paper-200 bg-white/60 space-y-2 text-sm">
      {blocked && <p className="alert-error">Contact is blocked. Manage blocked readers in Community.</p>}
      {request.requesterOffer && <p className="text-ink-700"><span className="text-paper-700">Offered in exchange:</span> {request.requesterOffer}</p>}
      {request.status === 'pending' && (isOwner ? <div className="flex flex-wrap items-center gap-2">
        <p className="flex-1 min-w-[10rem] text-ink-800"><strong>{request.requesterName}</strong> would like your book.</p>
        <button onClick={handleAccept} className="btn-primary text-sm py-1.5"><CheckCircle className="w-4 h-4" />Accept</button>
        <button onClick={handleDecline} className="btn-secondary text-sm py-1.5 text-red-700"><XCircle className="w-4 h-4" />Decline</button>
      </div> : <p className="text-ink-700">Waiting for the owner to respond.</p>)}
      {request.status === 'accepted' && (isConfirmed ? <div className="flex flex-wrap items-center gap-2">
        <p className="flex-1 min-w-[10rem] text-forest-800"><strong>Meetup confirmed</strong> · {SLOT_LABELS.find(s => s.id === request.confirmedSlot)?.label} at {request.confirmedSpot}</p>
        {isOwner && <button onClick={() => setShowQR(true)} className="btn-secondary text-sm py-1.5"><QrCode className="w-4 h-4" />Handoff QR</button>}
      </div> : <div className="flex flex-wrap items-center gap-2">
        <p className="flex-1 min-w-[10rem] text-forest-800"><strong>Accepted.</strong> {!isOwner ? 'Share when you’re free.' : hasAvailability ? 'Pick a time and place.' : `Waiting for ${request.requesterName}’s availability.`}</p>
        {scheduleAction && <button onClick={scheduleAction} className="btn-secondary text-sm py-1.5"><CalendarDays className="w-4 h-4" />{!isOwner ? 'Share availability' : 'Confirm time'}</button>}
      </div>)}
      {request.status === 'declined' && <p className="text-paper-700">This request was declined.</p>}
      {request.status === 'done' && <p className="text-forest-800">Handoff complete. Enjoy the book.</p>}
      {request.exchangeMode === 'sale' && ['pending', 'accepted'].includes(request.status) && <p className="hint">Agree on the final price here before you meet.</p>}
    </div>

    <div className="flex-1 overflow-y-auto px-4 md:px-8 py-4 space-y-2" aria-live="polite">
      <p className="text-center text-xs text-paper-600 py-1">{request.requesterName} asked {timeAgo(request.createdAt)}</p>
      {!messages.length && !isClosed && <p className="text-center text-sm text-paper-700 py-6">{isOwner ? `Say hello to ${request.requesterName} and suggest a pickup.` : 'Send a message to start coordinating.'}</p>}
      {messages.map(msg => {
        const isMe = msg.senderId === user.id;
        if (msg.text.startsWith('📅') || msg.text.startsWith('✅ Confirmed:')) return <div key={msg.id} className="flex justify-center"><p className="bg-paper-100 text-ink-700 text-xs px-3 py-1.5 rounded-full max-w-[85%] text-center">{msg.text.replace(/^(📅|✅) ?/, '')}</p></div>;
        return <div key={msg.id} className={`flex ${isMe ? 'justify-end' : 'justify-start'}`}>
          <div className={`max-w-[78%] md:max-w-[60%] px-3.5 py-2 rounded-2xl text-[15px] ${isMe ? 'bg-forest-700 text-ivory rounded-br-md' : 'bg-white border border-paper-200 text-ink-900 rounded-bl-md'}`}>
            {!isMe && <p className="text-xs font-medium mb-0.5 text-forest-800">{msg.senderName}</p>}
            <p className="whitespace-pre-wrap break-words">{msg.text}</p>
            <p className={`text-[11px] mt-1 ${isMe ? 'text-ivory/70' : 'text-paper-600'}`}>{timeAgo(msg.sentAt)}</p>
          </div>
        </div>;
      })}
      <div ref={bottomRef} />
    </div>

    {!isClosed && <div className="shrink-0 px-3 md:px-8 py-3 border-t border-paper-200 bg-ivory flex gap-2 items-center">
      {request.status === 'accepted' && !isConfirmed && scheduleAction && <button onClick={scheduleAction} aria-label={!isOwner ? 'Share availability' : 'Confirm time'} className="btn-icon bg-paper-100"><CalendarDays className="w-5 h-5" /></button>}
      <form onSubmit={handleSend} className="flex gap-2 flex-1">
        <input className="input flex-1" aria-label="Message" placeholder="Write a message…" maxLength={1000} value={text} onChange={e => setText(e.target.value)} />
        <button type="submit" disabled={!text.trim() || sending} className="btn-primary px-4" aria-label="Send"><Send className="w-4 h-4" /></button>
      </form>
    </div>}
  </div>;
}
