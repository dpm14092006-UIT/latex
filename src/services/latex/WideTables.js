// A two-column page has no place for a full-width table in the middle of it:
// table* waits for the top of a later page and \twocolumn[...] ends the page.
// This environment sets the table where it is typed. It takes back what the
// page holds so far, spreads it evenly over both columns, puts the table below
// and goes on with two shorter columns. A table that no longer fits on the
// page takes the top of the next one. While an earlier table still waits for
// its place, this one is kept back and follows the paragraph after which that
// table is out, so that a single late table does not hold up all later ones.
export const wideTableDefinition = String.raw`% Full-width tables in place on a two-column page.
\makeatletter
\newbox\vietlatex@table \newbox\vietlatex@held \newbox\vietlatex@next \newbox\vietlatex@all \newbox\vietlatex@discards
\newbox\vietlatex@left \newbox\vietlatex@leftnotes
\newbox\vietlatex@right \newbox\vietlatex@notes
\let\vietlatex@newpage\newpage \newtoks\vietlatex@output \newdimen\vietlatex@cost \newdimen\vietlatex@queued \newif\ifvietlatex@inplace
\def\vietlatex@tops{\ifx\@toplist\@empty\else
  \def\@elt##1{\unvcopy##1\vskip\floatsep}\@toplist \vskip-\floatsep \vskip\textfloatsep \let\@elt\relax \fi}
\AtBeginDocument{\savingvdiscards=1
  \let\vietlatex@makecol\@makecol
  \def\@makecol{%
    \if@twocolumn\if@firstcolumn
      % A column ended by hand keeps its length.
      \ifnum\outputpenalty>-\@M \global\vietlatex@inplacetrue \else \global\vietlatex@inplacefalse \fi
      \global\setbox\vietlatex@left\vbox{\vietlatex@tops\unvcopy\@cclv}%
      \global\setbox\vietlatex@leftnotes\copy\footins
    \fi\fi
    \vietlatex@makecol}%
  % A column of floats alone never passes \@makecol, so it cannot be taken back.
  \let\vietlatex@vtryfc\@vtryfc
  \let\@vtryfc\vietlatex@tryfc}
\def\vietlatex@tryfc#1{\vietlatex@vtryfc{#1}\if@fcolmade\if@firstcolumn \global\vietlatex@inplacefalse \fi\fi}
\newenvironment{vietlatexwidetable}
  {\par\global\setbox\vietlatex@table\vbox\bgroup\hsize\textwidth\@parboxrestore\begin{minipage}{\textwidth}}
  {\end{minipage}\egroup\aftergroup\vietlatex@place}
\def\vietlatex@place{%
  \vietlatex@release
  \if@twocolumn
    \ifx\@deferlist\@empty \vietlatex@set \else \global\setbox\vietlatex@held\box\vietlatex@table \fi
  \else \medskip\noindent\box\vietlatex@table\par\medskip \fi}
% No later table may overtake the one kept back.
\def\vietlatex@release{\ifvoid\vietlatex@held\else
  \global\setbox\vietlatex@next\box\vietlatex@table
  \global\setbox\vietlatex@table\box\vietlatex@held
  \ifx\@deferlist\@empty \vietlatex@set \else \vietlatex@float \fi
  \global\setbox\vietlatex@table\box\vietlatex@next \fi}
\def\vietlatex@retry{\ifvoid\vietlatex@held\else \ifvmode\ifinner\else \ifx\@deferlist\@empty
  \if@nobreak\else \ifnum\@listdepth=\z@ \vietlatex@release \fi\fi \fi\fi\fi\fi}
\@ifundefined{AddToHook}{}{%
  \AddToHook{para/before}{\vietlatex@retry}%
  \AddToHook{env/table/before}{\vietlatex@release}%
  \AddToHook{cmd/newpage/before}{\vietlatex@release}%
  \AddToHook{enddocument}{\par\vietlatex@release}}
\def\vietlatex@set{%
  \ifx\@deferlist\@empty \global\vietlatex@queued\z@ \fi
  \if@firstcolumn \global\vietlatex@inplacetrue \fi
  \ifx\@botlist\@empty\else \global\vietlatex@inplacefalse \fi
  \ifvietlatex@inplace \vietlatex@measure \fi
  \ifvietlatex@inplace \vietlatex@insert \else \vietlatex@float \fi}
\def\vietlatex@float{%
  \dimen@\ht\vietlatex@table \advance\dimen@\dp\vietlatex@table \advance\dimen@\dblfloatsep
  \advance\dimen@\vietlatex@queued
  % More waiting tables than the next page can take would drift from their
  % text: end this page so that they come out first.
  \ifdim\dimen@>.8\textheight \ifx\@deferlist\@empty\else
    \vietlatex@newpage \if@firstcolumn\else \vietlatex@newpage \fi
    \ifx\@deferlist\@empty \global\vietlatex@queued\z@ \fi
  \fi\fi
  \global\advance\vietlatex@queued\ht\vietlatex@table
  \global\advance\vietlatex@queued\dblfloatsep
  \begin{table*}[!tp]\unvbox\vietlatex@table\end{table*}}
\def\vietlatex@measure{%
  \global\setbox\vietlatex@right\box\voidb@x
  \global\setbox\vietlatex@notes\box\voidb@x
  % A page may have begun with nothing but footnotes on it.
  \ifdim\pagegoal<\maxdimen
    \begingroup
      \@tempswafalse \ifdim\pagetotal>\z@\else \@tempswatrue \null \fi
      \vietlatex@output\expandafter{\the\output}%
      \output{\ifnum\outputpenalty=-10017
          \global\setbox\vietlatex@discards\vbox{\pagediscards}%
          \global\setbox\vietlatex@right\vbox{\unvbox\@cclv}%
          \global\setbox\vietlatex@notes\box\footins
        \else \the\vietlatex@output \fi}%
      \nobreak\vskip\z@skip\penalty-10017
      \if@tempswa \global\setbox\vietlatex@right\box\voidb@x \fi
    \endgroup
  \fi
  \begingroup
    \vbadness\@M \vfuzz\maxdimen \splittopskip\topskip \splitmaxdepth\maxdimen \boxmaxdepth\maxdimen
    \setbox\vietlatex@all\vbox{%
      \if@firstcolumn\else
        \unvcopy\vietlatex@left
        \ifvoid\vietlatex@right\else
          % The first line of a column sits \topskip below its top, not a line apart.
          \dimen@\baselineskip \advance\dimen@-\topskip \advance\dimen@-\dp\vietlatex@left
          \nobreak\vskip\dimen@ \unvbox\vietlatex@discards
        \fi
      \fi
      \vietlatex@tops \unvcopy\vietlatex@right \unskip\unpenalty\unskip}%
    \dimen@.5\ht\vietlatex@all
    \ifdim\dimen@>\z@
      \loop
        \setbox\tw@\copy\vietlatex@all
        \setbox\z@\vsplit\tw@ to\dimen@
        \setbox\z@\vbox{\unvbox\z@}\setbox\tw@\vbox{\unvbox\tw@}%
        \@tempswafalse
        \ifdim\ht\z@>\dimen@ \@tempswatrue \fi
        \ifdim\ht\tw@>\dimen@ \@tempswatrue \fi
      \if@tempswa \advance\dimen@\p@ \repeat
    \fi
    \global\setbox\vietlatex@all\vbox{\offinterlineskip
      \ifx\@dbltoplist\@empty\else \vskip\dbltextfloatsep \vskip-\dblfloatsep \fi
      \ifdim\dimen@>\z@
        \hb@xt@\textwidth{\vtop{\hsize\columnwidth\unvbox\z@}\hfil\vtop{\hsize\columnwidth\unvbox\tw@}}%
        \vskip\dblfloatsep
      \fi
      \unvcopy\vietlatex@table}%
    \dimen@\ht\vietlatex@all \advance\dimen@\dp\vietlatex@all
    \advance\dimen@\ifx\@dbltoplist\@empty\dbltextfloatsep\else\dblfloatsep\fi
    \global\vietlatex@cost\dimen@
    \setbox\z@\vbox{\if@firstcolumn\else\unvcopy\vietlatex@leftnotes\fi \unvcopy\vietlatex@notes}%
    \ifdim\ht\z@>\z@ \advance\dimen@\ht\z@ \advance\dimen@\skip\footins \advance\dimen@2\baselineskip \fi
    \ifdim\dimen@>\@colht
      \global\vietlatex@inplacefalse
    \fi
  \endgroup
  \ifvietlatex@inplace\else
    \ifvoid\vietlatex@right\else
      \dimen@\dp\vietlatex@right \unvbox\vietlatex@right \prevdepth\dimen@
    \fi
    \ifvoid\vietlatex@notes\else \insert\footins{\unvbox\vietlatex@notes}\fi
  \fi}
\def\vietlatex@insert{%
  \if@firstcolumn \global\setbox\vietlatex@leftnotes\box\voidb@x \fi
  \let\@elt\relax
  \xdef\@freelist{\@freelist\@toplist\@midlist}%
  \global\let\@toplist\@empty \global\let\@midlist\@empty
  \@next\@currbox\@freelist{}{}%
  \global\setbox\@currbox\box\vietlatex@all
  \global\count\@currbox\tw@
  \@cons\@dbltoplist\@currbox
  \global\@dbltopnum\m@ne
  \global\@textfloatsheight\z@
  \global\advance\@colht-\vietlatex@cost
  \global\@firstcolumntrue
  \global\setbox\@leftcolumn\box\voidb@x
  \global\vsize\@colht \global\@colroom\@colht
  \@floatplacement
  \ifdim\@colht<3\baselineskip \begingroup \topskip\z@ \@emptycol \if@firstcolumn\else\@emptycol\fi \endgroup \fi
  \setbox\z@\vbox{\unvbox\vietlatex@leftnotes\unvbox\vietlatex@notes}%
  \ifdim\ht\z@>\z@ \insert\footins{\unvbox\z@}\fi}
\makeatother`
