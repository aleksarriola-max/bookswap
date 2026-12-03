import { useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageCircle, Search } from 'lucide-react';
import { useStoreVersion } from '../lib/cloud';
import { getRequestsForUser, getMessagesForRequest, getBooks } from '../store';
import Cover from '../components/BookCover';

const STATUS = {
  pending: ['Waiting for reply', 'bg-clay-50 text-clay-800'],
  accepted: ['Accepted', 'bg-forest-50 text-forest-800'],
  declined: ['Declined', 'bg-paper-100 text-paper-700'],
  done: ['Completed', 'bg-paper-100 text-paper-700'],
};
const FILTERS = [['all', 'All'], ['active', 'Active'], ['completed', 'History']];

function timeAgo(ts) {
  const mins = Math.floor((Date.now() - ts) / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

export default function Inbox({ user }) {
  useStoreVersion();
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const books = getBooks();
  const requests = getRequestsForUser(user.id).map(request => {
    const messages = getMessagesForRequest(request.id);
    return { ...request, lastMessage: messages[messages.length - 1] || null, book: books.find(book => book.id === request.bookId) };
  }).sort((a, b) => (b.lastMessage?.sentAt || b.createdAt) - (a.lastMessage?.sentAt || a.createdAt));
  const q = search.trim().toLowerCase();
  const shown = requests.filter(request => (filter === 'all' || (filter === 'active' ? ['pending', 'accepted'].includes(request.status) : ['done', 'declined'].includes(request.status)))
    && (!q || `${request.bookTitle} ${request.requesterName} ${request.book?.ownerName || ''}`.toLowerCase().includes(q)));

  return <div className="flex-1 min-h-0 overflow-y-auto">
    <div className="max-w-3xl px-4 md:px-8 pt-3 md:pt-6 pb-10">
      <h1 className="display text-2xl md:text-3xl font-semibold text-ink-900">Messages</h1>
      <p className="text-sm text-paper-700 mt-1">Agree on the price or swap, then plan a public meetup.</p>
      {!requests.length ? <div className="text-center py-16 space-y-3">
        <span className="inline-grid place-items-center w-14 h-14 rounded-full bg-paper-100 text-forest-700"><MessageCircle className="w-7 h-7" /></span>
        <h2 className="display text-xl font-semibold text-ink-900">No conversations yet</h2>
        <p className="text-ink-600 max-w-sm mx-auto">When you ask for a book, or someone asks for yours, the conversation appears here.</p>
        <Link to="/" className="btn-primary">Discover books</Link>
      </div> : <>
        <div className="mt-4 flex flex-wrap gap-2 items-center">
          <div className="relative flex-1 min-w-[12rem]"><Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-paper-500" aria-hidden="true" /><input type="search" className="input pl-9 py-2" aria-label="Search conversations" placeholder="Search books or readers" value={search} onChange={event => setSearch(event.target.value)} /></div>
          <div className="segmented" role="group" aria-label="Filter conversations">{FILTERS.map(([value, label]) => <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}</div>
        </div>
        {!shown.length ? <p className="text-ink-600 py-10 text-center">No conversations match.</p> : <ul className="mt-4 panel divide-y divide-paper-200 overflow-hidden">
          {shown.map(request => {
            const mine = request.requesterId === user.id;
            const other = mine ? request.book?.ownerName || 'the owner' : request.requesterName;
            const [label, style] = STATUS[request.status] || STATUS.pending;
            return <li key={request.id}><Link to={`/messages/${request.id}`} className="flex items-center gap-3.5 p-3.5 hover:bg-paper-50">
              <Cover book={request.book || { title: request.bookTitle }} className="w-11 h-16 rounded shadow-book shrink-0" compact />
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline justify-between gap-2"><p className="font-medium text-ink-900 truncate">{request.bookTitle}</p><span className="text-xs text-paper-600 shrink-0">{timeAgo(request.lastMessage?.sentAt || request.createdAt)}</span></div>
                <p className="text-sm text-paper-700 truncate">{mine ? `You asked ${other}` : `${other} wants to ${request.exchangeMode === 'sale' ? 'buy' : 'swap for'} it`}</p>
                {request.lastMessage && <p className="text-sm text-ink-700 truncate">{request.lastMessage.senderId === user.id ? 'You: ' : ''}{request.lastMessage.text}</p>}
              </div>
              <span className={`badge shrink-0 ${style}`}>{label}</span>
            </Link></li>;
          })}
        </ul>}
      </>}
    </div>
  </div>;
}
