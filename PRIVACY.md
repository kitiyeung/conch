# Conch privacy

Conch is two pieces of open-source software that you run yourself: a BUSY Bar app and an OpenClaw plugin. Nobody
behind this project runs a server, and neither piece sends anything to us or to any third party.

## The BUSY Bar app

- **Demo mode** makes no network requests.
- **Connected**, the app talks only to the listener address you type into its settings (your own Conch plugin). It
  asks for the list of pads, says which pad you pressed and for which agent, and fetches the answer. It sends nothing
  about the Bar, its screens or your other apps.
- The listener token is stored in the Bar's app settings as a sensitive field. The app remembers which agent you
  picked last on the Bar itself, and nothing else.
- Screen roles: answers are only drawn on a back screen you set as private. When it is public, the app asks the
  plugin for each ask's state only and never fetches an answer's text or a failed run's reason. The front screen shows a pad's short public label and whether an answer is ready, never the answer.

## The OpenClaw plugin

- Runs each ask as a turn of your own agent on your own gateway, with that agent's model and tools. What the agent
  reads to answer (calendar, mail, files) is what you already allowed it to read.
- Answers are not sent to any chat channel. They are kept in memory for the Bar (the last 24 asks) and are gone when
  the gateway restarts. The pads you set and the listener token are kept in the plugin's state folder, readable only
  by the gateway's user (mode 600).
- **The Bar and the plugin talk plain HTTP, unencrypted.** The listener token and every answer (which can summarise
  your mail, messages and calendar) cross your network in the clear, readable by anyone who can watch that traffic.
  Keep the listener on a network you trust, never open its port to the internet; the plugin warns at start when it
  listens on a public address.
- `clawpad_status` shows the token only to you, in your direct chat with the agent. Like anything in that chat, it
  stays in the transcript and goes to your model provider.
- Sends no analytics or telemetry anywhere.

## Contact

Open an issue at https://github.com/kitiyeung/conch/issues.
