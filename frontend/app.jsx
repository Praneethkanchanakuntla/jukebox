import { SignInButton, SignOutButton, UserButton, useAuth } from '@clerk/react';
import { useCallback, useEffect, useState } from 'react';
import './rooms.css';

const roleLabels = { host: 'Host', co_host: 'Co-host', listener: 'Listener' };

export default function App() {
  const { isLoaded, isSignedIn, sessionId, userId, getToken } = useAuth();

  return (
    <main className="jukebox">
      <header className="topbar">
        <h1>Jukebox</h1>
        {!isLoaded && <p role="status">Loading sign-in…</p>}
        {isLoaded && !isSignedIn && <SignInButton mode="modal" />}
        {isSignedIn && <div className="actions"><UserButton /><SignOutButton><button type="button">Log out</button></SignOutButton></div>}
      </header>
      {isSignedIn && <Rooms key={sessionId} userId={userId} getToken={getToken} />}
    </main>
  );
}

function Rooms({ userId, getToken }) {
  const [room, setRoom] = useState(null);
  const request = useCallback(async (path, { method = 'GET', data, form, signal } = {}) => {
    const token = await getToken();
    if (!token) throw new Error('Sign in again to continue.');

    const headers = { Authorization: `Bearer ${token}` };
    let body = form;
    if (data !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(data);
    }

    const response = await fetch(`/room${path}`, { method, headers, body, signal });
    const result = await response.json().catch(() => null);
    if (!response.ok) {
      const error = new Error(result?.error || `Request failed (HTTP ${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return result;
  }, [getToken]);

  return room ? (
    <ActiveRoom room={room} userId={userId} request={request} onUpdate={setRoom} />
  ) : (
    <RoomDirectory request={request} onEnter={setRoom} userId={userId} />
  );
}

function RoomDirectory({ request, onEnter, userId }) {
  const [rooms, setRooms] = useState(null);
  const [listError, setListError] = useState('');
  const [actionError, setActionError] = useState('');
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    request('/getAllRooms', { signal: controller.signal })
      .then((list) => {
        if (!controller.signal.aborted) {
          setRooms(list);
          setListError('');
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setListError(error.message);
      });
    return () => controller.abort();
  }, [request, revision]);

  function selectForm(nextForm) {
    setActionError('');
    setForm(nextForm);
  }

  async function enter(path, options, transform = (result) => result) {
    setBusy(true);
    setActionError('');
    try {
      onEnter(transform(await request(path, { ...options, method: 'POST' })));
    } catch (error) {
      setActionError(error.message);
    } finally {
      setBusy(false);
    }
  }

  function create(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const name = fields.get('name').trim();
    const passcode = fields.get('passcode');
    const locked = passcode.trim() !== '';
    if (!name) {
      setActionError('Enter a room name.');
      return;
    }
    enter('/createRoom', {
      form: new URLSearchParams({ name, passcode, locked: String(locked) }),
    }, (result) => ({ ...result, locked, created_by: userId }));
  }

  function join(room, passcode = '') {
    enter(`/openRoom/${room.id}`, { data: { passcode } });
  }

  return (
    <section>
      <div className="section-header">
        <h2>Rooms</h2>
        <div className="actions">
          <button disabled={busy} onClick={() => setRevision((value) => value + 1)}>Refresh</button>
          <button className="primary" disabled={busy} onClick={() => selectForm('create')}>Create room</button>
        </div>
      </div>
      {form === 'create' && (
        <form className="panel" onSubmit={create}>
          <fieldset disabled={busy}>
            <legend>Create room</legend>
            <label>Room name <input name="name" required maxLength={255} /></label>
            <label>Passcode (optional, locks the room) <input name="passcode" type="password" autoComplete="new-password" /></label>
            <div className="actions">
              <button className="primary" type="submit">{busy ? 'Creating…' : 'Create'}</button>
              <button type="button" onClick={() => selectForm(null)}>Cancel</button>
            </div>
          </fieldset>
        </form>
      )}
      {listError && <p role="alert">{listError}</p>}
      {actionError && <p role="alert">{actionError}</p>}
      {rooms === null && !listError && <p role="status">Loading rooms…</p>}
      {rooms?.length === 0 && <p>No rooms yet.</p>}
      <ul className="room-list">
        {rooms?.map((item) => (
          <li className="panel" key={item.id}>
            <div className="section-header">
              <div>
                <h3>{item.name}</h3>
                <p className="meta">{item.locked ? 'Locked' : 'Open'} · Hosted by {item.created_by}</p>
              </div>
              <button disabled={busy} onClick={() => {
                selectForm(item.locked ? item.id : null);
                if (!item.locked) join(item);
              }}>Join</button>
            </div>
            {form === item.id && (
              <form onSubmit={(event) => {
                event.preventDefault();
                join(item, new FormData(event.currentTarget).get('passcode'));
              }}>
                <fieldset disabled={busy}>
                  <label>Room passcode <input name="passcode" type="password" required autoFocus /></label>
                  <div className="actions">
                    <button className="primary" type="submit">{busy ? 'Joining…' : 'Join room'}</button>
                    <button type="button" onClick={() => selectForm(null)}>Cancel</button>
                  </div>
                </fieldset>
              </form>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ActiveRoom({ room, userId, request, onUpdate }) {
  const [members, setMembers] = useState(null);
  const [memberError, setMemberError] = useState('');
  const [presenceError, setPresenceError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [revision, setRevision] = useState(0);
  const { id } = room;
  const isHost = room.created_by === userId;

  useEffect(() => {
    const controller = new AbortController();
    request(`/${id}/members`, { signal: controller.signal })
      .then((list) => {
        if (!controller.signal.aborted) {
          setMembers(list);
          setMemberError('');
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setMemberError(error.message);
      });
    return () => controller.abort();
  }, [id, request, revision]);

  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function heartbeat() {
      try {
        await request('/heartbeat/', {
          method: 'PUT',
          data: { roomId: id },
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setPresenceError('');
          setRevision((value) => value + 1);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        setPresenceError(`Could not update presence: ${error.message}`);
        if (error.status === 404) {
          setRevision((value) => value + 1);
          return;
        }
      }
      if (!controller.signal.aborted) timer = window.setTimeout(heartbeat, 30_000);
    }
    timer = window.setTimeout(heartbeat, 30_000);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [id, request]);

  async function perform(action) {
    setBusy(true);
    setActionError('');
    try {
      await action();
    } catch (error) {
      setActionError(error.message);
    } finally {
      setBusy(false);
    }
  }

  function saveRoom(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const name = fields.get('name').trim();
    const locked = fields.has('locked');
    if (!name) {
      setActionError('Enter a room name.');
      return;
    }
    perform(async () => {
      await request(`/editRoom/${id}`, { method: 'PUT', data: { name, locked } });
      onUpdate({ ...room, name, locked });
      setEditing(false);
    });
  }

  function manageMember(member, role) {
    if (!role && !window.confirm(`Remove ${member.username} from this room?`)) return;
    perform(async () => {
      await request(`/${id}/members/${encodeURIComponent(member.member_id)}`, {
        method: role ? 'PUT' : 'DELETE',
        data: role ? { role } : undefined,
      });
      setRevision((value) => value + 1);
    });
  }

  function deleteRoom() {
    if (!window.confirm(`Delete “${room.name}”?`)) return;
    perform(async () => {
      await request(`/delete/${id}`, { method: 'DELETE' });
      onUpdate(null);
    });
  }

  function leaveRoom() {
    perform(async () => {
      try {
        await request(`/${id}/leave`, { method: 'POST' });
      } catch (error) {
        if (error.status !== 404) throw error;
      }
      onUpdate(null);
    });
  }

  return (
    <section>
      <div className="section-header">
        <div>
          <h2>{room.name}</h2>
          <p className="meta">{room.locked ? 'Locked' : 'Open'}</p>
        </div>
        <div className="actions">
          {isHost && <button disabled={busy} onClick={() => setEditing(!editing)}>Room settings</button>}
          <button disabled={busy} onClick={leaveRoom}>Leave room</button>
        </div>
      </div>
      {actionError && <p role="alert">{actionError}</p>}
      {presenceError && <p role="status">{presenceError}</p>}
      {editing && (
        <form className="panel" onSubmit={saveRoom}>
          <fieldset disabled={busy}>
            <legend>Room settings</legend>
            <label>Room name <input name="name" defaultValue={room.name} required maxLength={255} /></label>
            <label className="checkbox"><input name="locked" type="checkbox" defaultChecked={room.locked} /> Require the existing passcode</label>
            <div className="actions">
              <button className="primary" type="submit">Save settings</button>
              <button className="danger" type="button" onClick={deleteRoom}>Delete room</button>
            </div>
          </fieldset>
        </form>
      )}
      <div className="section-header">
        <h3>Members</h3>
        <button onClick={() => setRevision((value) => value + 1)}>Refresh members</button>
      </div>
      {memberError && <p role="alert">{memberError}</p>}
      {members === null && !memberError && <p role="status">Loading members…</p>}
      {members?.length === 0 && <p>No members yet.</p>}
      {!memberError && (
        <ul className="room-list">
          {members?.map((member) => {
            const role = member.Membership_role;
            return (
              <li key={member.member_id} className="panel section-header">
                <div>
                  <strong>{member.username}{member.member_id === userId && ' (you)'}</strong>
                  <p className="meta">{roleLabels[role]} · {member.is_online ? 'Online' : 'Offline'}</p>
                </div>
                {isHost && role !== 'host' && (
                  <div className="actions">
                    <button
                      disabled={busy || (role === 'listener' && !member.is_online)}
                      onClick={() => manageMember(member, role === 'co_host' ? 'listener' : 'co_host')}
                    >
                      {role === 'co_host' ? 'Make listener' : 'Make co-host'}
                    </button>
                    <button className="danger" disabled={busy} onClick={() => manageMember(member)}>Remove</button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
