import React from 'react';
import { REPERTOIRE_PREFIX } from '../repertoire';
import { routeHref } from '../routes';

/** In place of the practice page, when its address names a study that does not exist. */
export const StudyNotFound: React.FC<{ studyId: string }> = ({ studyId }) => {
  const isSong = studyId.startsWith(REPERTOIRE_PREFIX);
  return (
    <main className="library-page">
      <h1 className="page-title">{isSong ? 'Música não encontrada' : 'Estudo não encontrado'}</h1>
      <p className="empty-note">
        Não há {isSong ? 'música' : 'estudo'} no endereço <code>{studyId}</code>. O arquivo pode ter
        sido renomeado ou apagado.
      </p>
      <a
        className="btn btn-primary progress-start"
        href={routeHref({ page: isSong ? 'repertoire' : 'library' })}
      >
        Abrir {isSong ? 'o Repertório' : 'a Biblioteca'}
      </a>
    </main>
  );
};
