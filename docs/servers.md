# Servers

Call servers(action, payload). All actions except list, import, pickKey, draft test and new save take id (server ID). Successful mutations return true unless noted.

- list {} returns Profile[]. Profile = {id,name,host,port,username,auth:'agent'|'key'|'password',keyPath:string|null,jumpId:string|null,folder:string,tags:string[],environment:'none'|'production'|'staging'|'dev',fingerprint:string|null,connected,sessionId:string|null,terminals:[{id,chat?:thread}],tunnels:[{id,target,remotePort,localPort}],forwards:[{id,target,remotePort,localPort}]}.
- save {id?,name,host,port,username,auth,keyPath?,jumpId?,folder?,tags?,environment?} creates or edits, returns Profile. Changing the endpoint, jump host, authentication method, key path or username disconnects. Editing name, folder, tags or environment preserves sessions and forwards. import {} reads ~/.ssh/config on explicit request and returns unsaved save payloads. pickKey {} returns a local path or null. A blank key path prompts on each connection. Passwords and passphrases stay in the runtime.
- connect, reconnect, test, disconnect, remove, forget {id}. Connect and reconnect open one shell. test {profile} validates an unsaved form without creating a server. New or changed sign-ins use temporary credentials. An unchanged saved sign-in uses its existing credentials and host pin. Test by ID remains available. Forget clears remembered credentials and disconnects. Reload list after changes.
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

## Chat access and demo

Connect first. MCP tools list project links and explicit grants. Specify resource as the ID from list_resources. The HTTP endpoint is private to the current turn. Grants live in memory for up to one hour. Changes to the connection or session invalidate existing access. Revocation cancels active work. Untrusted tool output is limited to 32,000 characters. The resource-audit.jsonl file records operation names, identifiers, times and success without queries, commands, paths or results.

Orbit Edge uses an ephemeral SSH key, synthetic password and random loopback port. Its shell simulates commands against an in-memory tree. Try ls, cat README.txt, tail -f /var/log/api.log, Ctrl+C, df, top or systemctl status. A chat beside it calls the real tools: write "Check the disk" or "run ls". The loopback fixtures exercise push, reattachment, password and encrypted-key authentication, jump routing, SFTP and forwards. Actual Windows OpenSSH agent behavior and external hosts remain unverified.
