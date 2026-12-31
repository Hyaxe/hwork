import HardDrive from '@lucide/svelte/icons/hard-drive'
import Monitor from '@lucide/svelte/icons/monitor'
import Terminal from '@lucide/svelte/icons/square-terminal'
import type { Protocol, Security, Server } from './types'

/** What each kind of server is called, and what opening it does. */
export const protocols = {
  ssh: {
    label: 'SSH terminal and files',
    icon: Terminal,
    connect: 'Connect',
    again: 'New terminal'
  },
  sftp: { label: 'SFTP files', icon: HardDrive, connect: 'Connect', again: 'Browse files' },
  ftp: { label: 'FTP files', icon: HardDrive, connect: 'Connect', again: 'Browse files' },
  rdp: {
    label: 'Remote Desktop (RDP)',
    icon: Monitor,
    connect: 'Connect',
    again: 'Show desktop'
  }
}
export const encryption: Record<Security, string> = {
  explicit: 'TLS',
  implicit: 'TLS from the start (port 990)',
  none: 'None'
}
export const portOf = (protocol: Protocol, security?: Security | null) =>
  ({ ssh: 22, sftp: 22, ftp: security === 'implicit' ? 990 : 21, rdp: 3389 })[protocol]
export const hasShell = (server?: Pick<Server, 'protocol'>) => server?.protocol === 'ssh'
export const hasDesktop = (server?: Pick<Server, 'protocol'>) => server?.protocol === 'rdp'
/** Whether a chat can work beside it. */
export const hasChat = (server?: Pick<Server, 'protocol'>) => hasShell(server) || hasDesktop(server)
export const hasFiles = (server?: Pick<Server, 'protocol'>) => !!server && !hasDesktop(server)
