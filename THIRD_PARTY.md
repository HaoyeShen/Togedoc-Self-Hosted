# Third-party components

The project license applies to Togedoc's own code. Libraries, fonts, language
runtimes and imported assets retain their respective licenses.

* The web UI and Harness use React or browser DOM code, Tiptap/ProseMirror,
  CodeMirror, Yjs, SheetJS CE, JSZip, OpenCC and other libraries. Versions and
  integrity values are recorded in the two package-lock files. The build collects
  their distributed license and notice files into THIRD-PARTY-NOTICES.txt.
* The embedded MicroPython runtime is provided by the MicroPython project.
  Its copyright and license notices are in src/python/MicroPython-LICENSE.txt
  and the generated notice files. Text conversion data, DM Sans and Public Sans retain
  their respective licenses. See public/assets/studio-public-sans-OFL.txt.
* The interface uses Paper Shaders, Chroma.js and GSAP. The generated
  notices contain their upstream attributions and license information,
  including the [GSAP license](https://gsap.com/standard-license/).
* Harness distributions include Electron and Chromium. Consult the license
  files included with Electron and the Resources folder in the application.
  Packaged clients omit Happy DOM's bundled test TLS identity. Happy DOM is
  used to parse local document markup, with remote resource loading disabled.
* The Python server uses the dependencies in python_server/requirements.lock.
  Installed distributions contain their own license information in the
  corresponding dist-info directories. Platform-specific offline packages also include
  CPython from the python-build-standalone project. See the runtime's LICENSE
  and share/doc directories for the bundled runtime components.

The platform-specific server archives include the runtime and dependencies.
The portable ZIP includes the built web UI and Python source. Use Docker or
install the listed Python dependencies before starting it. No externally
hosted font, editor or script is required to edit a document.
