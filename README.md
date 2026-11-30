# Env Manager

Open a `.env` or `.env.*` file in the desktop VS Code editor. Env Manager compares files in the same directory and updates the comparison as you type or as files change on disk.

Env Manager also checks workspace folders for `.env.example`. When `.env` is absent, **Create .env** creates and opens it with the template's keys in order and blank values. When `.env` is missing keys, **Add Missing Keys** opens it and appends blank assignments. Fill in the values and save the changes in VS Code.

- **Yellow** lines have a different value in at least one sibling environment file. The inline hint names the files that differ.
- **Green** lines match all sibling environment files that define that key. Hover to see which files were compared.
- **Missing keys** from `.env.example` appear in Problems and in an **Add … from .env.example** action above the first line. Clicking the action appends blank assignments to the current editor. You fill in the values and save the file yourself.

`.env.example` supplies the expected keys. Runtime value comparison covers files such as `.env`, `.env.staging`, `.env.production`, and custom names such as `.env.local`. A key with no comparable sibling value keeps its regular editor styling. If a file defines the same key twice, the last assignment is used.

Install the VSIX using **Extensions: Install from VSIX…**. To run from source, open this extension folder in VS Code and press **F5**.
