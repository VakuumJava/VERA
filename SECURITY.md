# Security

VERA reads files that may be hostile, so mistakes in this area matter.

Please report a problem privately: use [Report a vulnerability](https://github.com/VakuumJava/VERA/security/advisories/new) or write to Vakuum (@vakuum_code). Give us time to fix it before you publish details. Describe how to reproduce it and which version you used. Do not send live malware without asking first.

## What VERA protects

- Importing and analyzing a file never runs it.
- The service listens on the loopback interface only and answers only to the window that started it. Every session has its own random token.
- Engines run in child processes with time and memory limits.
- The key for the optional assistant is kept in the system keychain and never written to disk by VERA.

## What it does not

- Child processes are not a virtual machine. A flaw in IDA, LIEF or another engine could still affect your account. Open dangerous samples inside a virtual machine.
- The sandbox in Solver is meant for your own scripts.
- The debugger runs the program for real, after you allow it.
