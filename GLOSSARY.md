# OSRS Tracker

A self-hosted tracker for Old School RuneScape players: hiscores, Grand Exchange prices, and the progress a RuneLite plugin syncs in.

## Language

### Who is asking

**Posture**:
How a server is set up to trust its callers: guest, LAN or public. It decides whether there are **Accounts** and which **API tokens** exist.

**Account**:
A login on a public server, with a username and a password.
_Avoid_: User

**API token**:
What a caller sends to prove who it speaks for: an **Account token** or the **LAN token**.

**Account token**:
An **API token** that speaks for one **Account**.

**LAN token**:
The one **API token** a LAN server hands to every caller. It speaks for no **Account** and may reach any **Player**.
_Avoid_: Wildcard token

### Who is played

**Player**:
An Old School RuneScape character whose progress the tracker shows.

**RSN**:
A **Player**'s in-game name, which is how the tracker tells one **Player** from another.

**Playing as**:
The **Player** a browser has picked to look at. It chooses whose data is shown and gives no rights over it.

**Claim**:
An **Account**'s hold on an **RSN**. Made the first time the **Account** syncs as that **Player**, ended when the **Account** releases it.

**Release**:
An **Account** giving up its **Claim** on an **RSN**. Whoever syncs as that name next claims it.

**Binding**:
An **Account**'s tie to an account hash, the number RuneLite gives the logged-in OSRS account and the plugin sends with each sync. Made the first time a sync carries it. An **Account** can hold several; an account hash belongs to one **Account**.

### What is synced

**Synced data**:
Everything the plugin has sent for one **Player**, kept as **Sections**.
_Avoid_: Leagues sync

**Section**:
One kind of **Synced data**: league tasks, quests, achievement diaries, combat achievements or the collection log. A **Section** never synced is missing; one synced with nothing in it is empty.
