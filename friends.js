(() => {
    'use strict';

    const $ = id => document.getElementById(id);
    const emptyState = () => ({ friends: [], pending: [], blocked: [] });
    let friendsState = emptyState();
    let activeFilter = 'all';
    let searchQuery = '';
    let openSequence = 0;
    let feedbackTimer = null;

    function accountStorageKey() {
        let identity = '';
        try {
            identity = window.kaiLoadActiveAccountUuid?.() || '';
        } catch { /* use the visible account name below */ }

        if (!identity) identity = $('profileName')?.textContent?.trim() || 'guest';
        return `kaiLauncherFriends:${encodeURIComponent(String(identity).trim().toLowerCase())}`;
    }

    function normalizeFriendsData(value) {
        if (!value || typeof value !== 'object') return emptyState();
        return {
            friends: Array.isArray(value.friends) ? value.friends : [],
            pending: Array.isArray(value.pending) ? value.pending : [],
            blocked: Array.isArray(value.blocked) ? value.blocked : []
        };
    }

    async function fetchFriends() {
        try {
            friendsState = normalizeFriendsData(JSON.parse(localStorage.getItem(accountStorageKey()) || 'null'));
        } catch (error) {
            console.warn('[Friends] Could not load saved friends:', error);
            friendsState = emptyState();
        }
        return friendsState;
    }

    async function saveFriends() {
        try {
            localStorage.setItem(accountStorageKey(), JSON.stringify(friendsState));
            return { success: true };
        } catch (error) {
            console.warn('[Friends] Could not save friends:', error);
            return { success: false, error: 'Could not save your friends list on this device.' };
        }
    }

    function sameUser(first, second) {
        const firstId = String(first?.id || '').replace(/-/g, '').toLowerCase();
        const secondId = String(second?.id || '').replace(/-/g, '').toLowerCase();
        if (firstId && secondId) return firstId === secondId;
        return String(first?.username || '').toLowerCase() === String(second?.username || '').toLowerCase();
    }

    async function sendFriendRequest(profile) {
        const allUsers = [...friendsState.friends, ...friendsState.pending, ...friendsState.blocked];
        if (allUsers.some(user => sameUser(user, profile))) {
            return { success: false, error: `${profile.username} is already added or has an active request.` };
        }

        friendsState.pending.push({
            ...profile,
            status: 'pending',
            direction: 'outgoing',
            createdAt: new Date().toISOString()
        });
        const saved = await saveFriends();
        return saved.success ? { success: true } : saved;
    }

    async function respondFriendRequest(requestId, response) {
        const requestIndex = friendsState.pending.findIndex(request => request.id === requestId);
        if (requestIndex < 0) return { success: false, error: 'That friend request is no longer available.' };

        const [request] = friendsState.pending.splice(requestIndex, 1);
        if (response === 'accept' && request.direction === 'incoming') {
            const friend = { ...request, direction: undefined, status: request.status || 'offline' };
            delete friend.createdAt;
            friendsState.friends.push(friend);
        } else if (!['decline', 'cancel'].includes(response)) {
            friendsState.pending.splice(requestIndex, 0, request);
            return { success: false, error: 'Invalid friend request response.' };
        }

        return saveFriends();
    }

    async function removeFriend(friendId) {
        friendsState.friends = friendsState.friends.filter(friend => friend.id !== friendId);
        return saveFriends();
    }

    async function toggleBlock(user, blocked = true) {
        friendsState.friends = friendsState.friends.filter(friend => !sameUser(friend, user));
        friendsState.pending = friendsState.pending.filter(request => !sameUser(request, user));
        friendsState.blocked = friendsState.blocked.filter(entry => !sameUser(entry, user));
        if (blocked) friendsState.blocked.push({ ...user, status: 'offline' });
        return saveFriends();
    }

    function normalizeUuid(value) {
        return String(value || '').replace(/-/g, '').trim().toLowerCase();
    }

    async function lookupPlayer(value) {
        const input = String(value || '').trim();
        const uuid = normalizeUuid(input);
        const isUuid = /^[a-f0-9]{32}$/i.test(uuid);

        if (isUuid) {
            const response = await fetch(`https://sessionserver.mojang.com/session/minecraft/profile/${encodeURIComponent(uuid)}`);
            if (response.status === 404 || response.status === 204) throw new Error('That Minecraft UUID was not found.');
            if (!response.ok) throw new Error('Mojang profile lookup failed. Please try again.');
            const profile = await response.json();
            if (!profile?.id || !profile?.name) throw new Error('That Minecraft UUID was not found.');
            return { id: normalizeUuid(profile.id), username: profile.name };
        }

        if (!/^[A-Za-z0-9_]{3,16}$/.test(input)) {
            throw new Error('Enter a valid Minecraft username (3–16 characters) or UUID.');
        }

        const response = await fetch(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(input)}`);
        if (response.status === 404 || response.status === 204) throw new Error(`Minecraft username “${input}” does not exist.`);
        if (response.status === 429) throw new Error('Mojang is receiving too many lookups. Please try again shortly.');
        if (!response.ok) throw new Error('Mojang profile lookup failed. Please try again.');
        const profile = await response.json();
        if (!profile?.id || !profile?.name) throw new Error(`Minecraft username “${input}” does not exist.`);
        return { id: normalizeUuid(profile.id), username: profile.name };
    }

    function showFeedback(message, type = '') {
        clearTimeout(feedbackTimer);
        const feedback = $('friendsFeedback');
        if (!feedback) return;
        feedback.style.transition = 'opacity .18s ease, visibility .18s ease';
        feedback.textContent = message || '';
        feedback.classList.toggle('is-error', type === 'error');
        feedback.classList.toggle('is-success', type === 'success');
        feedback.style.visibility = message ? 'visible' : 'hidden';
        feedback.style.opacity = message ? '1' : '0';
        feedback.setAttribute('aria-hidden', String(!message));
        if (!message) return;

        feedbackTimer = setTimeout(() => {
            feedback.textContent = '';
            feedback.classList.remove('is-error', 'is-success');
            feedback.style.opacity = '0';
            feedback.style.visibility = 'hidden';
            feedback.setAttribute('aria-hidden', 'true');
            feedbackTimer = null;
        }, 3000);
    }

    function showToast(message) {
        let toast = $('friendsToast');
        if (!toast) {
            toast = document.createElement('div');
            toast.id = 'friendsToast';
            toast.className = 'friends-toast';
            toast.setAttribute('role', 'status');
            toast.setAttribute('aria-live', 'polite');
            document.body.appendChild(toast);
        }
        toast.textContent = message;
        toast.classList.add('visible');
        clearTimeout(toast.dismissTimer);
        toast.dismissTimer = setTimeout(() => toast.classList.remove('visible'), 2600);
    }

    function isOnline(friend) {
        return ['online', 'in-game', 'ingame'].includes(String(friend?.status || '').toLowerCase());
    }

    function setCounts() {
        const counts = {
            all: friendsState.friends.length + friendsState.pending.length + friendsState.blocked.length,
            online: friendsState.friends.filter(isOnline).length,
            pending: friendsState.pending.length,
            blocked: friendsState.blocked.length
        };
        Object.entries(counts).forEach(([key, count]) => {
            const badge = document.querySelector(`[data-friends-count="${key}"]`);
            if (badge) badge.textContent = String(count);
        });
    }

    function statusFor(item, kind) {
        if (kind === 'pending') return { label: 'Pending', className: 'pending' };
        if (kind === 'blocked') return { label: 'Blocked', className: 'blocked' };
        const status = String(item.status || 'offline').toLowerCase();
        if (status === 'ingame' || status === 'in-game') return { label: 'In-Game', className: 'ingame' };
        if (status === 'online') return { label: 'Online', className: 'online' };
        return { label: 'Offline', className: 'offline' };
    }

    function createAction(label, action, id, className = '') {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `friends-action${className ? ` ${className}` : ''}`;
        button.dataset.action = action;
        button.dataset.friendId = id;
        button.textContent = label;
        return button;
    }

    function createFriendRow(item, kind) {
        const row = document.createElement('article');
        row.className = 'friends-row';
        row.dataset.friendId = item.id;
        row.dataset.kind = kind;

        const avatar = document.createElement('img');
        avatar.className = 'friends-avatar';
        avatar.width = 40;
        avatar.height = 40;
        avatar.alt = '';
        avatar.loading = 'lazy';
        avatar.src = `https://mc-heads.net/avatar/${encodeURIComponent(normalizeUuid(item.id))}/40`;
        avatar.onerror = () => {
            const fallback = document.createElement('span');
            fallback.className = 'friends-avatar';
            fallback.setAttribute('aria-hidden', 'true');
            fallback.textContent = String(item.username || '?').charAt(0).toUpperCase();
            avatar.replaceWith(fallback);
        };

        const person = document.createElement('div');
        person.className = 'friends-person';
        const username = document.createElement('strong');
        username.textContent = item.username || 'Minecraft Player';
        const presence = document.createElement('span');
        const status = statusFor(item, kind);
        presence.className = `friends-presence ${status.className}`;
        presence.textContent = status.label;
        person.append(username, presence);

        const actions = document.createElement('div');
        actions.className = 'friends-actions';
        if (kind === 'friend') {
            actions.append(
                createAction('Invite / Copy Server', 'copy-server', item.id, 'primary'),
                createAction('Remove', 'remove', item.id),
                createAction('Block', 'block', item.id, 'danger')
            );
        } else if (kind === 'pending' && item.direction === 'incoming') {
            actions.append(
                createAction('Accept', 'accept', item.id, 'primary'),
                createAction('Decline', 'decline', item.id, 'danger')
            );
        } else if (kind === 'pending') {
            actions.append(createAction('Cancel', 'cancel', item.id));
        } else {
            actions.append(createAction('Unblock', 'unblock', item.id));
        }

        row.append(avatar, person, actions);
        return row;
    }

    function getVisibleItems() {
        let items = [];
        if (activeFilter === 'all') {
            items = [
                ...friendsState.friends.map(item => ({ item, kind: 'friend' })),
                ...friendsState.pending.map(item => ({ item, kind: 'pending' })),
                ...friendsState.blocked.map(item => ({ item, kind: 'blocked' }))
            ];
        } else if (activeFilter === 'online') {
            items = friendsState.friends.filter(isOnline).map(item => ({ item, kind: 'friend' }));
        } else if (activeFilter === 'pending') {
            items = friendsState.pending.map(item => ({ item, kind: 'pending' }));
        } else if (activeFilter === 'blocked') {
            items = friendsState.blocked.map(item => ({ item, kind: 'blocked' }));
        }

        const query = searchQuery.trim().toLowerCase();
        if (query) items = items.filter(({ item }) => String(item.username || '').toLowerCase().includes(query));
        return items.sort((first, second) => String(first.item.username || '').localeCompare(String(second.item.username || '')));
    }

    function renderFriends() {
        setCounts();
        const container = $('friendsList');
        if (!container) return;
        container.replaceChildren();

        const items = getVisibleItems();
        if (!items.length) {
            const empty = document.createElement('div');
            empty.className = 'friends-empty';
            const icon = document.createElement('span');
            icon.className = 'friends-empty-mark';
            icon.innerHTML = '<i class="ki ki-users" aria-hidden="true"></i>';
            const title = document.createElement('strong');
            const description = document.createElement('p');
            const messages = {
                all: ['Your friends list is ready', 'Add a Minecraft username above to send your first request.'],
                online: ['No friends online', 'Online friends will appear here when presence sync is connected.'],
                pending: ['No pending requests', 'Incoming and outgoing friend requests will appear here.'],
                blocked: ['No blocked players', 'Players you block will be listed here.']
            };
            const [heading, text] = messages[activeFilter];
            title.textContent = heading;
            description.textContent = searchQuery
                ? `No ${activeFilter === 'all' ? 'players' : activeFilter} match “${searchQuery}”.`
                : text;
            empty.append(icon, title, description);
            container.appendChild(empty);
            return;
        }

        items.forEach(({ item, kind }) => container.appendChild(createFriendRow(item, kind)));
    }

    async function open() {
        const sequence = ++openSequence;
        await fetchFriends();
        if (sequence !== openSequence) return;
        renderFriends();
    }

    function getCurrentServerAddress() {
        const game = window.kaiGameState;
        if (game && game.isGameRunning === false) return '';
        return String(
            game?.currentServerIp || game?.currentServerIP || game?.serverIp || game?.serverIP ||
            window.kaiCurrentServerIp || window.kaiCurrentServerIP || ''
        ).trim();
    }

    async function copyServerAddress() {
        const address = getCurrentServerAddress();
        if (!address) {
            showToast('No joined server IP is currently available to copy.');
            return;
        }

        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(address);
            } else {
                const input = document.createElement('textarea');
                input.value = address;
                input.style.position = 'fixed';
                input.style.opacity = '0';
                document.body.appendChild(input);
                input.select();
                const copied = document.execCommand('copy');
                input.remove();
                if (!copied) throw new Error('Clipboard access is unavailable.');
            }
            showToast(`Server address copied: ${address}`);
        } catch (error) {
            showToast(error.message || 'Could not copy the server address.');
        }
    }

    async function handleAddFriend(event) {
        event.preventDefault();
        const input = $('friendsAddInput');
        const button = $('friendsAddButton');
        const value = input?.value.trim() || '';
        if (!value) {
            showFeedback('Enter a Minecraft username or UUID first.', 'error');
            input?.focus();
            return;
        }

        if (button) {
            button.disabled = true;
            button.querySelector('span').textContent = 'Looking up...';
        }
        showFeedback('Looking up Minecraft profile…');

        try {
            const profile = await lookupPlayer(value);
            const currentName = $('profileName')?.textContent?.trim();
            if (currentName && currentName.toLowerCase() === profile.username.toLowerCase()) {
                throw new Error('You cannot add your own account as a friend.');
            }
            const result = await sendFriendRequest(profile);
            if (!result.success) throw new Error(result.error);
            input.value = '';
            showFeedback(`Friend request sent to ${profile.username}.`, 'success');
            renderFriends();
        } catch (error) {
            showFeedback(error.message || 'Could not send friend request.', 'error');
        } finally {
            if (button) {
                button.disabled = false;
                button.querySelector('span').textContent = 'Add Friend';
            }
        }
    }

    async function handleListAction(event) {
        const button = event.target.closest('[data-action]');
        if (!button) return;
        const { action, friendId } = button.dataset;
        const item = [...friendsState.friends, ...friendsState.pending, ...friendsState.blocked]
            .find(friend => friend.id === friendId);
        if (!item) return;

        button.disabled = true;
        try {
            let result = { success: true };
            if (action === 'copy-server') {
                await copyServerAddress();
            } else if (action === 'remove') {
                result = await removeFriend(friendId);
                if (result.success) showToast(`${item.username} removed from friends.`);
            } else if (action === 'block') {
                result = await toggleBlock(item, true);
                if (result.success) showToast(`${item.username} blocked.`);
            } else if (action === 'unblock') {
                result = await toggleBlock(item, false);
                if (result.success) showToast(`${item.username} unblocked.`);
            } else if (['accept', 'decline', 'cancel'].includes(action)) {
                result = await respondFriendRequest(friendId, action);
                if (result.success) {
                    const message = action === 'accept' ? `You and ${item.username} are now friends.`
                        : action === 'cancel' ? `Request to ${item.username} canceled.`
                            : `Request from ${item.username} declined.`;
                    showToast(message);
                }
            }
            if (!result.success) throw new Error(result.error || 'Could not update your friends list.');
            renderFriends();
        } catch (error) {
            showToast(error.message || 'Could not update your friends list.');
        } finally {
            button.disabled = false;
        }
    }

    function initialize() {
        $('friendsAddForm')?.addEventListener('submit', handleAddFriend);
        $('friendsSearchInput')?.addEventListener('input', event => {
            searchQuery = event.target.value || '';
            renderFriends();
        });
        document.querySelectorAll('[data-friends-filter]').forEach(button => {
            button.addEventListener('click', () => {
                activeFilter = button.dataset.friendsFilter;
                document.querySelectorAll('[data-friends-filter]').forEach(tab => {
                    const active = tab === button;
                    tab.classList.toggle('active', active);
                    tab.setAttribute('aria-pressed', String(active));
                });
                renderFriends();
            });
        });
        $('friendsList')?.addEventListener('click', handleListAction);
    }

    window.kaiFriendsView = { open, fetchFriends, sendFriendRequest, respondFriendRequest, removeFriend, toggleBlock };
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initialize, { once: true });
    } else {
        initialize();
    }
})();
