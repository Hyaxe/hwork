import type { Problem, Draft } from './types'

/** Says what happened and what to do, in place of the runtime's short error. */
export function explain(error: unknown, server: Draft | undefined): Problem {
  const text = error instanceof Error ? error.message : String(error)
  const where = server ? server.host + ':' + server.port : 'the server'
  if (/host key changed/i.test(text))
    return {
      fix: 'trust',
      title: 'This server has a different identity now',
      text: `The key from ${where} is not the one you trusted, so hwork refused to connect. This happens after a reinstall, and also when someone intercepts the connection. Ask the administrator which it is before you go on.`
    }
  if (/host key rejected/i.test(text))
    return {
      title: 'Connection stopped',
      text: 'You chose not to trust the key this server presented. Compare its fingerprint with the administrator, then try again.'
    }
  if (/key selection cancelled/i.test(text))
    return {
      title: 'No key chosen',
      text: 'This server signs in with a private key. Try again and choose the key file.'
    }
  if (/invalid (private )?key/i.test(text))
    return {
      title: 'That file is not a usable private key',
      text: 'Choose the private key itself, not the .pub file next to it.'
    }
  if (/ssh agent/i.test(text))
    return {
      title: 'The SSH agent is not running',
      text: 'Start the OpenSSH Authentication Agent service in Windows and add your key with ssh-add, or switch this server to a key file or password.',
      fix: 'edit'
    }
  if (/password|passphrase/i.test(text) && /cancel/i.test(text))
    return {
      title: 'No password entered',
      text: 'Try again and enter the password when hwork asks for it.'
    }
  if (/SSH server unreachable/i.test(text))
    return {
      title: 'Server unreachable',
      text: `Check the address, port and network route to ${where}.`,
      fix: 'edit'
    }
  if (/SSH sign-in refused/i.test(text))
    return {
      title: `Could not sign in to ${server?.name ?? 'the server'}`,
      text:
        `${where} did not accept ` +
        (server?.auth === 'password'
          ? 'the password. If the password changed, forget the saved one and try again.'
          : server?.auth === 'key'
            ? 'the key. Check that the key belongs to ' + server.username + '.'
            : 'a key from the SSH agent. Check that ssh-add -l lists the right key.'),
      fix: server?.auth === 'password' ? 'forget' : 'edit'
    }
  if (/already connected or connecting/i.test(text))
    return { title: 'Another window is connecting', text: 'Wait for it to finish, then try again.' }
  if (/^(disconnected|not connected)\.?$/i.test(text))
    return { title: 'Disconnected', text: 'The connection closed before the terminal opened.' }
  return { title: 'Could not open a terminal', text }
}

const sftp: [RegExp, string][] = [
  [/permission denied/i, 'Your account is not allowed to do that here.'],
  [/no such file/i, 'It no longer exists on the server.'],
  [/not connected|disconnected/i, 'The server is not connected.'],
  [/^failure$/i, 'The server refused. The name may already be taken.'],
  [/binary files/i, 'This is not a text, image, video or audio file. Download it instead.']
]
export function explainFile(error: unknown) {
  const text = error instanceof Error ? error.message : String(error)
  return sftp.find(([pattern]) => pattern.test(text))?.[1] ?? text
}
