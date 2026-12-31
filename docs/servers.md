# Servers

Call servers(action, payload). All actions except list, import, pickKey, draft test and new save take id (server ID). Successful mutations return true unless noted.

- list {} returns Profile[]. Profile = {id,name,protocol:'ssh'|'sftp'|'ftp'|'rdp',security:'explicit'|'implicit'|'none'|null,host,port,username,auth:'agent'|'key'|'password',keyPath:string|null,jumpId:string|null,folder:string,tags:string[],environment:'none'|'production'|'staging'|'dev',fingerprint:string|null,connected,sessionId:string|null,terminals:[{id,chat?:thread}],tunnels:[{id,target,remotePort,localPort}],forwards:[{id,target,remotePort,localPort}]}.
- save {id?,name,protocol?,security?,host,port,username,auth,keyPath?,jumpId?,folder?,tags?,environment?} creates or edits, returns Profile. Changing the endpoint, jump host, authentication method, key path or username disconnects. Editing name, folder, tags or environment preserves sessions and forwards. import {} reads ~/.ssh/config on explicit request and returns unsaved save payloads. pickKey {} returns a local path or null. A blank key path prompts on each connection. Passwords and passphrases stay in the runtime.
- connect, reconnect, test, disconnect, remove, forget {id}. Connect and reconnect open one shell on an SSH server. test {profile} validates an unsaved form without creating a server. New or changed sign-ins use temporary credentials. An unchanged saved sign-in uses its existing credentials and host pin. Test by ID remains available. Forget clears remembered credentials and disconnects. Reload list after changes.
- connect distinguishes "SSH server unreachable", "SSH sign-in refused" and "SSH host key changed". After a mismatch, trust {id} asks to replace the pin with the fingerprint observed by the runtime. Verify both fingerprints independently. Declining leaves the pin unchanged. Acceptance closes existing connections and changes the resource revision. Reconnect to check the new pin.
- terminal {id} opens another shell and returns {id} (terminal ID). attach {id,terminalId} returns {output:string} recent scrollback. input {id,terminalId,text}, resize {id,terminalId,cols,rows}, closeTerminal {id,terminalId}. bind {id,thread,terminalId|null} picks the terminal a chat types in, or null for one of its own. It fails while a command of that chat runs. Push {event:'term',id:terminalId,data:string} and {event:'servers'} on state changes. No polling.
- files {id,path?} returns {folder,entries:[{name,folder:boolean,size,modified?:epochMilliseconds,mode?:number,symlink:boolean}],partial}. read {id,path} returns UTF-8 string (128 KiB preview). Pictures up to 50 MiB, video and audio open in a tab through `GET /media?server=&path=`, and a click on a picture opens the large view. SVG opens as text. write {id,path,text,create?} (create:true refuses an existing file), mkdir {id,path}, rename {id,path,to}, delete {id,path} (one confirmation naming server and path, including all descendants), upload {id,path:directory}, download {id,path:file}. Use absolute remote paths. Picker cancellation returns false. Picker transfers require fresh destinations, max 64 MiB. Downloads suggest the remote basename. For drops use upload {id,path,name,data} with one filename and canonical base64, at most 4 MiB decoded per file to fit the 6 MiB frame. Both upload paths require confirmation and refuse replacement. Transfers accept requestId and push {event:'server-transfer',id,requestId,bytes,total}. The action reply signals completion. Recursive deletion unlinks symbolic links, rejects aliased parent paths and refuses root. SFTP operations are not atomic. Avoid concurrent changes to the tree. A failure can leave a partially deleted folder. logs {id,path} returns last 32 KiB of a regular /var/log/*.log.
- tunnel {id,target,remotePort,localPort,save?:boolean} returns {id,target,remotePort,localPort}. Local port 0 allocates a loopback port. untunnel {id,tunnelId} stops it. forgetForward {id,tunnelId} removes a saved definition. Other local processes can access listeners.
- exec {id,command,requestId?,timeout?} returns {output,exitCode,truncated}. cancel {id,requestId} closes the channel. Remote processes may survive cancellation.
- stats {id} returns the load of a connected Linux server: {supported:true,host,cores,cpu,history:number[],load:number[],memory:{used,total},swap:{used,total}|null,network:{up,down,sent,received},uptime,users:[{name,count}],disks:[{mount,used,total,percent}]}. Sizes are bytes, uptime is seconds, cpu is a percentage and history holds its last 60 values. up and down are bytes per second. cpu, up and down are null until there are two samples. A server without a POSIX shell or /proc returns {supported:false}.

Verify the SHA256 host key independently on first use. Changed keys block connection. Use least-privilege accounts. Project links confer no authority. Grants list {thread}, set {thread,kind:'servers'|'databases',resource:id,level:'read'|'write',expires:epochMilliseconds}, revoke {thread,kind,resource}. List returns an array of grants. Arbitrary SSH commands require write authority.

## Runtime behavior

The server form has a field for the password or the passphrase of an encrypted key, sent as credential {secret,remember} with save and test. Without one, hwork asks when it connects. Selecting **Remember on this computer** enables DPAPI CurrentUser persistence. Otherwise the credential lives in memory until forgotten, edited to another endpoint or closed. Authentication uses a single hidden password challenge when keyboard-interactive is needed. Multi-factor sequences are unsupported. Config import reads literal Host aliases, HostName, User, Port and the first usable IdentityFile path. Absolute local paths and ~/ paths are supported. A stored path is checked for a regular file up to 64 KiB and parsed in the runtime at sign-in. Key contents are never stored in the profile. Wildcards, Match sections, includes and commands are ignored. Import never opens a key file.

The runtime pauses terminal output while delivering each push, retains the most recent 256 Ki characters per shell and accepts up to 64 Ki characters per input. The exec action merges stdout and stderr up to 65,536 characters and closes the channel after 15 seconds by default (60 seconds maximum). Stopping a forward closes its local sockets. Saved definitions are restarted explicitly with tunnel.

sshd prints the login text (message of the day, last login) once per connection, in its first shell. The runtime keeps what that shell printed before the first key press, up to 32 Ki characters and without the prompt, and starts later shells of the same connection with the part they did not print themselves. It shows the state at sign-in. A banner sent before authentication opens the first shell. A server that prints nothing, for example with a .hushlogin file, stays silent.

## FTP, SFTP and Remote Desktop

Every profile has a `protocol`: `ssh` (default, also for profiles saved before), `sftp`, `ftp` or `rdp`. An SSH server already includes its files. Choose SFTP for an account that has no shell.

| | SSH | SFTP | FTP | RDP |
| --- | --- | --- | --- | --- |
| Terminal, stats, tunnels | yes | no | no | no |
| Chat beside it | yes | no | no | yes |
| Files | yes | yes | yes | no |
| Sign-in | agent, key, password | agent, key, password | password | password |
| Jump host | yes | yes | no | yes |
| Chats, with a grant | terminal and file tools | read and list files | read and list files | [desktop tools](#chat-beside-a-remote-desktop) |

Only an SSH server can be a jump host or carry a database. An action a server cannot do fails with "This server has no terminal" or "This server has no files". connect opens a terminal only on SSH.

**FTP.** `security` is `explicit` (TLS on the normal port, the default), `implicit` (TLS from the start, usually port 990) or `none`. hwork never falls back to plain text. The certificate is checked before the username is sent. One that no known authority vouches for is shown with its SHA256 fingerprint, pinned like a host key and replaced with trust. Data connections must resume the same TLS session or show the same certificate. Only passive mode is supported. The user `anonymous` needs no password. electron/servers/ftp.cjs answers the calls that files.cjs makes over SFTP, so limits and confirmations are the same. It keeps up to three sign-ins and settles for fewer when the server allows fewer. FTP cannot refuse to replace a file, so hwork looks for the name first, and another client can still take it in between.

**Remote Desktop.** The desktop opens in a tab of Servers. The client is [IronRDP](https://github.com/Devolutions/IronRDP), compiled to WebAssembly. It runs in a worker of the runtime, one per session, so the password never reaches the page. Only pictures, sound and copied text do.

- test looks for a Remote Desktop at the address without sending a name, because signing in would take the desktop away from whoever is using it. connect signs in with Network Level Authentication, or over TLS when the server asks for no more. A server that offers neither is refused.
- The certificate is checked before anything about the account is sent. One that no known authority vouches for, which is the usual case, is shown with its SHA256 fingerprint, pinned like a host key and replaced with trust.
- The desktop starts at the size of its tab and follows it, with the scale of the screen. A server that keeps its own size is shown smaller when it does not fit.
- Keys travel by position, so the session uses the first keyboard layout of the Windows user who runs hwork. Change it in the session when you type in another one. Keys that change area stay with hwork. The Windows key and Alt+Tab reach the desktop only in full screen. A button in the header sends Ctrl+Alt+Del.
- Text copied on the server goes to this computer. Text from here is sent only when you press Ctrl+V or Shift+Insert inside the desktop, up to 1 Mi characters. Pasting from a menu of the server does not see it. Files and pictures are not shared, and neither are drives, printers, microphones, cameras or smart cards.
- Closing the tab disconnects. Windows keeps the session open and connecting again goes on with it.
- Kerberos, Remote Desktop gateways, Microsoft Entra sign-in and several monitors are not supported.

connect takes `size: {width,height,scale}` in pixels and percent. A window follows a connected desktop on its own WebSocket, described in the [protocol](protocol.md#remote-desktops). electron/servers/rdp.cjs keeps the session. In electron/servers/desktop, worker.cjs gives IronRDP stand-ins for a canvas and a WebSocket, link.cjs opens the connection and checks the certificate, and screen.cjs decides what each window still has to receive.

## Live stats

The strip under a connected server shows CPU, memory, disks, network, uptime and signed-in users every two seconds. Select it for totals, load, swap and every disk. The pulse button in the header hides it. It turns amber from 80% and red from 95%.

It installs nothing. The runtime opens one extra channel with `sh` on the existing connection and asks it for a sample when a window wants one, so windows share samples. The commands only read: /proc, `uname`, `df` and `who`. The channel closes about ten seconds after the last window stops looking, and nothing keeps running on the server. Network adds up the interfaces of the default route, so container bridges are not counted twice. Disks leave out memory, snap and container mounts. Chats have no access to this action.

## Chat beside a server

The robot button in the header of Servers opens a chat at the right of the terminal. It is an ordinary thread that belongs to that server, so it also appears in Threads under the name of the server, and its header there leads back. Each server remembers the chat that was open. The menu at its top lists earlier ones. In a narrow window the chat takes the place of the files.

The chat types in a real terminal. The first command opens one, shown as a tab with a robot, and later ones reuse it, so the folder and variables stay. The menu under the message moves the chat to any other open terminal of that server. You can type there too, for example a password or Ctrl+C.

The access menu under the message decides what needs an answer:

| Access | Read the screen | Run and type |
| --- | --- | --- |
| Ask me | asks | asks |
| Can read | yes | asks |
| Can run commands | yes | yes |

Read and run access last one hour, count only for that chat and end early when you choose Ask me. That also sends Ctrl+C to a command in progress.

What the agent gets:

- terminal_run {resource,command,wait?} types a command and Enter, then returns what it printed and how it ended: finished with its exit code, waiting for input, asking for a password or still running. It waits up to 45 seconds.
- terminal_read {resource,wait?} returns the recent screen without typing.
- terminal_input {resource,text?,key?,wait?} answers a program or presses a key such as Ctrl+C.

The runtime refuses to type while another program has the terminal, while you have an unfinished line there, or into a password prompt. It never types a password. To know where a command ends it defines a small hook for that shell session only (bash, zsh and sh). Nothing is written to files on the server, and the marks are removed before the output reaches a window. In another shell it watches for the prompt instead, without exit codes. electron/servers/control.cjs holds all of this.

## Chat beside a remote desktop

The robot button of a connected desktop opens a chat beside it, and any other chat can ask for the desktop as for a server. The model needs to accept pictures.

| Access | Take pictures | Click, type and scroll |
| --- | --- | --- |
| Ask me | asks | asks |
| Can look | yes | asks |
| Can control | yes | yes |

Before a click you see a ring on the desktop where it will land. A notice on the desktop names the chat that looks or acts, and the tab gets a robot. Click, type or scroll there, or press Stop, and the chat stops: what it held is let go and its tools refuse until you write to it again. Moving the pointer across does not count. If the chat was only looking, using the desktop does not stop it, but Stop does. A chat does not begin to act within three seconds of your last key or click. Two chats cannot act on one desktop at a time.

Know what this gives away:

- Each picture goes to the provider of the model with everything on the screen, passwords and private messages included. Close what it should not see.
- The model can misread the screen or miss a button. Text on the screen, such as a web page or an email, may try to give it orders. The tools tell it to treat that as data, which lowers the risk and does not remove it. Prefer Ask me for anything that sends, buys or deletes.
- A desktop can do whatever its account can. An account with few rights limits the harm.

What the agent gets:

- desktop_screenshot {resource,wait?,x?,y?,width?,height?,save?} returns a JPEG. A part of the desktop comes with more detail. `save` also keeps a PNG in the captures folder of the hwork profile, so that a reply can show it. hwork never deletes those files.
- desktop_click {x,y,target,button?,count?}, desktop_drag {x,y,to_x,to_y,target} and desktop_scroll {x,y,direction,amount?}. `target` is what the agent says is there, and you read it in the question.
- desktop_type {text} sends letters as they are, whatever the keyboard layout. desktop_key {keys,count?} presses a combination such as ctrl+s and finds the letter on the layout of the session: QWERTY, QWERTZ and AZERTY.

Every action returns a new picture once the screen is still, or after three seconds. Pictures are at most 1568 pixels long and about 1.15 megapixels, because models shrink larger ones and their coordinates would no longer match. The runtime converts coordinates to real pixels, and refuses them when the desktop changed its size since the last picture. Opening the chat changes it. Pictures are not stored in the thread, though the CLI of the provider may keep them in its own session files. hwork cannot tell a password field from another, so the tools only instruct the model not to type passwords. electron/servers/desktop/control.cjs holds all of this.

## Chat access and demo

Connect first. MCP tools list project links and explicit grants. Specify resource as the ID from list_resources. The HTTP endpoint is private to the current turn. Grants live in memory for up to one hour. Changes to the connection or session invalidate existing access. Revocation cancels active work. Untrusted tool output is limited to 32,000 characters. The resource-audit.jsonl file records operation names, identifiers, times and success without queries, commands, paths or results.

Orbit Backups (SFTP), Orbit Media (FTP) and Orbit Desktop (RDP) are simulated on loopback too. The desktop is drawn by hwork: move its window, type in it and resize the tab. A chat beside it calls the real tools: write "Take a screenshot", "Click on reports" or "type hello".

Orbit Edge uses an ephemeral SSH key, synthetic password and random loopback port. Its shell simulates commands against an in-memory tree. Try ls, cat README.txt, tail -f /var/log/api.log, Ctrl+C, df, top or systemctl status. A chat beside it calls the real tools: write "Check the disk" or "run ls". The loopback fixtures exercise push, reattachment, password and encrypted-key authentication, jump routing, SFTP and forwards. Actual Windows OpenSSH agent behavior and external hosts remain unverified.
