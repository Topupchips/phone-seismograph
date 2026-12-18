# Phone Seismograph

**Try it now on your phone:** https://topupchips.github.io/phone-seismograph/


Your phone has a sensor that feels every tiny vibration. This is one web page that reads it and turns your phone into a toy earthquake detector: a live seismograph trace, a "shake detected" trigger, and a log of every shake with its peak and time.

It is a toy. It is not an earthquake warning system. See the limits below.

## Run it

Phones only share motion data with pages served over https, so the easy way is GitHub Pages:

1. Fork this repo (or upload the files to a new repo of your own).
2. In the repo go to Settings, Pages, pick "Deploy from a branch", choose `main` and `/ (root)`, and save. After a minute you get a link like `https://yourname.github.io/phone-seismograph/`.
3. Open that link on your phone, tap **Start** (on iPhone, allow motion access when asked), and lay the phone flat on a table. Tap the table.

On a laptop it still works: run `python3 -m http.server 8080`, open `http://localhost:8080`, press Start, then **Simulate shake**. Laptops have no motion sensor, so the page tells you it is using a simulated signal.

No install, no build step, no libraries.

## How it works

1. **Read the sensor.** The browser's DeviceMotion API gives acceleration on three axes, many times a second. On iPhone the page has to ask permission after a tap, which is why there is a Start button.
2. **Remove gravity.** Gravity is a constant 9.81 m/s² pull. A high-pass filter on each axis throws away anything constant and keeps the fast changes, so the phone can sit in any position.
3. **STA/LTA trigger.** This is the classic method from seismology. Keep a short-term average (the last half second) and a long-term average (about the last 10 seconds, meaning "what is normal here"). When short divided by long jumps past the threshold, something just started shaking. The sensitivity slider sets that threshold.
4. **Log it.** Each event gets a start time, its peak acceleration and how long it lasted.

Files:

- `seismo.js`: the filter and the trigger. Pure functions, runs in Node too.
- `app.js`: sensor reading, permission flow, drawing.
- `test/seismo.test.js`: unit tests on synthetic data.

## Tests

```
npm test
```

No dependencies to install. The tests feed in quiet sensor noise followed by a burst of shaking and check that it triggers on the burst and not before, at 30, 60 and 100 readings per second, and that 10 minutes of plain noise causes no false alarm.

## Does Google really do this?

Yes. The Android Earthquake Alerts System uses the accelerometers in Android phones as a crowd-sourced earthquake detection network.

- Google's announcement (August 2020): https://blog.google/products/android/earthquake-detection-and-alerts/
- Google Research write-up (July 2025): https://www.research.google/blog/android-earthquake-alerts-a-global-system-for-early-warning/

Google's system combines signals from many phones at once on a server, which is how it tells a real earthquake from one phone being bumped. This project is one phone, on its own, with a simple trigger. Same sensor, very different thing.

## Honest limits

- It cannot tell an earthquake from a door slam, footsteps, a washing machine or you picking the phone up. Anything that shakes the phone sets it off.
- One phone cannot give early warning. Real systems need many sensors spread over a region.
- Phone accelerometers are noisy compared to a real seismometer. Small, distant quakes are far below what this can see.
- Browsers limit how often and how precisely they report motion, and it differs between phones.
- The screen has to stay on and the page has to stay open. The page asks the browser to keep the screen awake where that is supported.
- Do not use this for safety. For real alerts, use your phone's built-in earthquake alerts and your local authorities.

## License

MIT, Ansh Tuli.
