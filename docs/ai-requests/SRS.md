# Ask about the cameras: requirements

ROADMAP F65 and F66. Design: [DESIGN.md](DESIGN.md). Tests: [TC.md](TC.md).

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2027-01-01 | Youngho Kim | First version: `NN_Analysis` on this PC, and other AI services. |
| 1.1 | 2027-01-01 | Youngho Kim | FR-2, FR-4: the tool `ask` for what `analyze` does not understand. |

The user types what they want to know about the cameras, in plain words. A program on this PC (`nn_mcp` of [NN_Analysis](https://github.com/melchi45/nn_analysis), its chapter 10)
or an AI service that the user chose answers from the pictures and data of the cameras that are shown. Extension only.

## FR-1: The panel

- **Ask about the cameras** in the header opens a panel at the right edge. The page and its dialogs, also the multi-camera view, keep beside it from 900 pixels of width on; below that it covers the page.
- It opens by itself when the program is installed and NN_Analysis is chosen, until the user closes it. That is kept.
- Requests and answers stand below each other, at most 100, in the memory of the window. Three examples can be clicked.
- Enter sends, Shift+Enter makes a new line. While an answer is awaited the button cancels.
- It tells which cameras a request is about, with the letter that the request can use ("camera A").

## FR-2: NN_Analysis

- The extension is a client of the Model Context Protocol, and `nn_mcp` the server. The native host starts it at the first request and passes the lines on. Nothing leaves the PC.
- The program stands at one fixed place: `nn-analysis` in the data folder of the native host (`%LOCALAPPDATA%\WisenetIPInstaller\nn-analysis\nn_mcp.exe` on Windows). **No message can name another program.** When it is missing, the panel names the folder.
- `requests.ckpt` in the same folder is its language model; an `.onnx` file there replaces the detector of the extension.
- `tools.ckpt` there is the language model of its tool `ask`. Without it, or with a program that has no such tool (before 0.1.1), everything else works as before.

## FR-3: What is sent

- The cameras of the multi-camera view while it is open, else the selected player. Only those that show a picture. Not one with a fisheye lens.
- For a camera that is analyzed now ("Analyze video"): what was found, with position, track, and with [FR-10 of the video analysis](../video-analysis/SRS.md) on, the vector of clothes and shape. Then no picture.
- For any other: a JPEG of at most 1280 pixels, if the program can look at pictures. Otherwise the panel asks to turn the video analysis on.
- No address of a stream, no account, no password.

## FR-4: Answers

| Request | Answer |
|---|---|
| which cameras show people, vehicles, … | number per camera, and pieces of the picture |
| how many | number per camera |
| somebody stays longer than a time | goes on: each one once, when the time is reached |
| who is also on another camera | goes on: each one once, with the other camera and a likeness. Needs FR-10 of the video analysis. A suggestion, no identification |
| a calculation, with `ask` | a sentence, and below it what was calculated ("17*23 = 391") |
| something else | with `ask`, a sentence that says what the program can do; otherwise "I did not understand that". Never a guess |

- Boxes show in the video for 5 seconds.
- Kinds of objects: person, car, truck, bus, motorcycle, bicycle; "vehicle" is any of the last five.

## FR-5: Requests that go on

- One at a time; a new one ends the one before. Pictures are sent every 2 seconds.
- What is new comes into the panel, into the event history as "AI request", and as a popup (one per camera) if those are on.
- **Stop** ends it, as do closing the window, the end of the program and 5 failures in a row; the panel tells the reason. Nothing is sent while no camera shows a picture.

## FR-6: Other AI services

- Claude, Gemini, ChatGPT, Muse, or another address in the format of OpenAI's Chat Completions: `https://`, or `http://` on this PC only.
- **Pictures leave the PC.** So nothing is sent before the user allowed it for that service, in each window again. Another address asks again.
- The key stays in the memory of the window: not in the storage of the browser, a file or the log. The model and the address are kept.
- At most 9 cameras, 1024 pixels each. The answer names the service and the number of pictures, and says that an AI can be wrong.
- One answer about the pictures of now. Requests do not go on, because each picture costs money.
- Copilot is not offered: it has no address that a key opens. It can use this program's own [MCP server](../mcp-server.md).
- The request and the camera names are sent as they are; the service is told not to guess who a person is, and that text in a picture is not a request.

## Not planned

- Names or faces of people. Changing anything on a camera through a request.
