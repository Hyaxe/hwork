import type { Problem, Draft } from './types'

/** Says what happened and what to do, in place of the runtime's short error. */
export function explain(error: unknown, server: Draft | undefined): Problem {
  const text = error instanceof Error ? error.message : String(error)
  const where = server ? server.host + ':' + server.port : 'the server'
  if (/certificate changed/i.test(text))
    return {
      fix: 'trust',
      title: 'This server has a different certificate now',
      text: `The certificate from ${where} is not the one you trusted, so hwork stopped before signing in. This happens when it is renewed, and also when someone intercepts the connection. Ask the administrator which it is before you go on.`
    }
  if (/certificate rejected/i.test(text))
    return {
      title: 'Connection stopped',
      text: 'You chose not to trust the certificate this server presented. Compare its fingerprint with the administrator, then try again.'
    }
  if (/FTP encryption unavailable/i.test(text))
    return {
      title: 'This server does not offer encryption',
      text: 'hwork did not send the password. If you accept that anyone on the way can read it and the files, choose None as the encryption of this server.',
      fix: 'edit'
    }
  if (/Remote Desktop encryption unavailable/i.test(text))
    return {
      title: 'This desktop does not offer encryption',
      text: `${where} only takes the old, unprotected Remote Desktop. hwork did not send the password. Turn on TLS or Network Level Authentication on that computer.`
    }
  if (/Remote Desktop access denied/i.test(text))
    return {
      title: 'This account may not use Remote Desktop',
      text: `${where} accepted the sign-in but does not let ${server?.username ?? 'this account'} in. An administrator can add the account to Remote Desktop Users.`,
      fix: 'edit'
    }
  if (/Remote Desktop connection lost/i.test(text))
    return {
      title: 'The connection was lost',
      text: `${where} hung up while signing in. Try again in a moment.`
    }
  if (/Remote Desktop failed/i.test(text))
    return {
      title: 'The remote desktop did not start',
      text: `${where} answered, but the session could not be set up. It may ask for something hwork does not support, such as a smart card.`
    }
  if (/(FTP|Remote Desktop) sign-in refused/i.test(text))
    return {
      title: `Could not sign in to ${server?.name ?? 'the server'}`,
      text: `${where} did not accept the username or password. If the password changed, forget the saved one and try again.`,
      fix: 'forget'
    }
  if (/FTP server refused/i.test(text))
    return {
      title: 'The server refused the connection',
      text: `${where} answered but did not let this account in. It may have too many connections open.`
    }
  if (/SFTP unavailable/i.test(text))
    return {
      title: 'This server has no SFTP',
      text: 'The sign-in worked, but the server does not offer file transfer over SSH.',
      fix: 'edit'
    }
  if (/Remote Desktop did not answer/i.test(text))
    return {
      title: 'No Remote Desktop there',
      text: `Something answers at ${where}, but it is not Remote Desktop. Check the port.`,
      fix: 'edit'
    }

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
  if (/(server|Desktop) unreachable/i.test(text))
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
    return { title: 'Disconnected', text: 'The connection closed before it was ready.' }
  return {
    title: server && server.protocol !== 'ssh' ? 'Could not connect' : 'Could not open a terminal',
    text
  }
}

/** Why a remote desktop that was open is over, from what the server said. */
export function explainEnd(reason: string): Problem {
  if (/another user connected/i.test(reason))
    return {
      title: 'Opened somewhere else',
      text: 'The same account signed in to this computer from another place, so this session was closed.'
    }
  if (/logging off|logoff/i.test(reason))
    return { title: 'Signed out', text: 'The session on the server ended.' }
  if (/limit timer/i.test(reason))
    return { title: 'Session timed out', text: 'The server closes sessions after a while.' }
  if (/connection lost|Remote Desktop failed/i.test(reason))
    return {
      title: 'The connection was lost',
      text: 'The session usually stays open on the server. Connect again to go on with it.'
    }
  return { title: 'The server closed the session', text: 'Connect again to open a new one.' }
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
