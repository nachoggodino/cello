<div align="center">
  <img src="apps/playground/public/cello-logo-bylaws.svg" width="104" alt="" />
  <h1>Cello Bylaws</h1>
</div>

## I. Cello is free

Everyone must be free to read, write, share and implement the Cello format. We will keep its specification public and will never require anyone to pay a fee, register an account or ask permission to use the language.

We choose the GNU GPLv3 for our reference implementation because that freedom must extend to the next person who receives the software. Anyone who distributes it, with or without changes, must give recipients access to the corresponding source and preserve their freedom to study, modify and share it. We pass on the same freedoms we receive from HyperFormula under the GPLv3.

## II. Cello is a format

Cello is the language in which a spreadsheet is written. Its scope ends with the format.

We should build editors, viewers, calculation engines and other tools around Cello, and encourage others to build their own. No application or service may become a prerequisite for understanding a workbook. Even if every Cello tool disappeared, the public specification and the text of a workbook should be enough to build a new one.

## III. Cello is light

Both the language and the files we write in it must stay lightweight. A small table should take only a few lines. Every addition to the format must justify the complexity it introduces.

A `.cel` file must contain only plain text that people can read and independent tools can interpret. Formulas belong in the file. Executable code, embedded scripts and calculation engines belong in the tools that process it.
