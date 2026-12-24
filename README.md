# GLIM

**[Play it in your browser](https://rezait00.github.io/glim/)**

![Glim dives from the hotel tower, Manhattan behind](docs/pictures/dive-with-manhattan.jpg)

You are Glim, a small lamplighter robot in Brooklyn Heights, late on a sunny afternoon. Carry a flame from Love Lane over the rooftops to the river and light all 16 lamps on the way. The last one is the great lamp on the Promenade, in front of Manhattan. The flame burns down, and every lamp refills it.

| | |
|---|---|
| ![Willow Street](docs/pictures/running-down-willow-street.jpg) | ![The Lamplighter Roof](docs/pictures/on-the-lamplighter-roof.jpg) |

## Before you start

- You need a computer with a keyboard and mouse or a gamepad. Phones only get a message.
- The game is about 130 MB. It starts after roughly 45 MB and loads the rest while you play.
- It was made and tested in Chrome on a strong graphics card. If it does not run smoothly, choose Low under Settings, Quality. It has not been tested in Firefox or Safari.

## Controls

| | Keyboard and mouse | Gamepad |
|---|---|---|
| Run | W A S D or arrows | left stick |
| Look | mouse | right stick |
| Jump (hold for higher, again in the air to hop) | Space | A or RB |
| **Super leap** (hold, aim, let go) | Shift or right mouse | RT |
| Air dash | E or left mouse | X or LB |
| Slide; in the air: fall fast and roll | C or V | B or LT |
| Back to the last lamp | R | Back |
| Photo camera | P | |
| Pause | Esc | Start |

Super leap: hold Shift, then press W and let go. Without W, Glim goes straight up.

Medals: silver under 1:55, gold under 1:20, and one more under 1:00. There are also 20 hidden fireflies, five short trials and ghosts to race.

## Run it yourself

With [Node.js](https://nodejs.org) installed:

```
npm ci
npm run build
npx vite preview
```

`src` is the program (TypeScript, three.js, WebGL 2), `public` holds the finished models, pictures and sounds. The branch `gh-pages` is the built game behind the link above.

## Credits

Built with Claude. Houses, streets and trees stand where New York City's open data says they are. The city gives no warranty and does not endorse this game. Everything that came from outside is listed in [CREDITS.md](CREDITS.md), the licences of the program parts and the typeface are in [THIRD-PARTY.txt](THIRD-PARTY.txt). Names, signs and brands in the game are invented.
