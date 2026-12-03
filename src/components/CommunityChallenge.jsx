import { getBooks, canSeeBook } from '../store';
import { monthlyHandoffs } from '../lib/community';
import { useStoreVersion } from '../lib/cloud';

// This month's completed handoffs among listings the reader can see. Real counts only.
export default function CommunityChallenge({ groupId = '' }) {
  useStoreVersion();
  const books = getBooks().filter(book => canSeeBook(book) && (!groupId || book.groupId === groupId));
  const count = monthlyHandoffs(books);
  return <section className="card p-3 space-y-1" aria-label="Handoffs this month">
    <h2 className="text-sm font-bold text-warm-800">{groupId ? 'Group' : 'Community'} handoffs this month</h2>
    <p className="text-2xl font-bold text-warm-900 tabular-nums">{count}</p>
    <p className="text-xs text-warm-600">{count ? 'Completed handoffs recorded this month on listings you can see.' : 'No completed handoffs yet this month. Every book you pass along counts here.'}</p>
  </section>;
}
